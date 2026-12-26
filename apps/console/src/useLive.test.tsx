import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLive } from './useLive';

class FakeWS {
  static all: FakeWS[] = [];
  onopen?: () => void;
  onmessage?: (e: { data: string }) => void;
  onclose?: (e: { code: number }) => void;
  constructor(public url: string) {
    FakeWS.all.push(this);
  }
  close() {}
}
const last = () => FakeWS.all[FakeWS.all.length - 1];
const snapshot = { t: 'snapshot', moviles: [], orders: [], queue: [], sanctions: [], alerts: [] };

beforeEach(() => {
  FakeWS.all = [];
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', FakeWS);
  sessionStorage.setItem('central.token', 'tok');
  sessionStorage.setItem('central.role', 'operator');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe('useLive', () => {
  it('cierre inesperado → offline y reconecta a 1 s, luego 2 s', () => {
    const { result } = renderHook(() => useLive());
    expect(FakeWS.all).toHaveLength(1);
    expect(last().url).toBe('ws://localhost:3000/api/ws?token=tok');
    expect(result.current.status).toBe('connecting');
    act(() => last().onclose!({ code: 1006 }));
    expect(result.current.status).toBe('offline');
    act(() => void vi.advanceTimersByTime(999));
    expect(FakeWS.all).toHaveLength(1);
    act(() => void vi.advanceTimersByTime(1));
    expect(FakeWS.all).toHaveLength(2);
    act(() => last().onclose!({ code: 1006 }));
    act(() => void vi.advanceTimersByTime(1999));
    expect(FakeWS.all).toHaveLength(2);
    act(() => void vi.advanceTimersByTime(1));
    expect(FakeWS.all).toHaveLength(3);
  });

  it('4401 hace logout', () => {
    const onLogout = vi.fn();
    window.addEventListener('central:logout', onLogout);
    renderHook(() => useLive());
    act(() => last().onclose!({ code: 4401 }));
    expect(onLogout).toHaveBeenCalled();
    expect(sessionStorage.getItem('central.token')).toBeNull();
    act(() => void vi.advanceTimersByTime(20000));
    expect(FakeWS.all).toHaveLength(1);
    window.removeEventListener('central:logout', onLogout);
  });

  it('snapshot pone online y reinicia la espera', () => {
    const { result } = renderHook(() => useLive());
    act(() => last().onclose!({ code: 1006 }));
    act(() => void vi.advanceTimersByTime(1000));
    act(() => last().onclose!({ code: 1006 }));
    act(() => void vi.advanceTimersByTime(2000));
    act(() => last().onmessage!({ data: JSON.stringify(snapshot) }));
    expect(result.current.status).toBe('online');
    act(() => last().onclose!({ code: 1006 }));
    act(() => void vi.advanceTimersByTime(1000));
    expect(FakeWS.all).toHaveLength(4);
  });

  it('25 s sin recibir nada: da la conexión por muerta aunque el navegador no avise; una señal de vida lo evita', () => {
    const { result } = renderHook(() => useLive());
    act(() => last().onmessage!({ data: JSON.stringify(snapshot) }));
    expect(result.current.since).toBeNull();
    act(() => void vi.advanceTimersByTime(20_000));
    const heard = Date.now();
    act(() => last().onmessage!({ data: '{"t":"ping"}' }));
    act(() => void vi.advanceTimersByTime(24_999));
    expect(result.current.status).toBe('online');
    act(() => void vi.advanceTimersByTime(1));
    expect(result.current.status).toBe('offline');
    expect(result.current.since).toBe(heard); // desde la última vez que se supo algo, no desde que se notó
    const dead = last();
    act(() => void vi.advanceTimersByTime(1000));
    expect(FakeWS.all).toHaveLength(2);
    act(() => dead.onclose?.({ code: 1006 })); // el aviso tardío del socket viejo no molesta al nuevo
    act(() => last().onmessage!({ data: JSON.stringify(snapshot) }));
    expect(result.current.status).toBe('online');
    expect(result.current.since).toBeNull();
  });

  it('un intento que nunca llega a abrir también vence', () => {
    renderHook(() => useLive());
    act(() => void vi.advanceTimersByTime(26_000));
    expect(FakeWS.all).toHaveLength(2);
  });
});
