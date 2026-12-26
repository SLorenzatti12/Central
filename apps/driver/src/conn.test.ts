import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Conn, type WsLike } from './conn';
import type { Action } from './state';

class FakeWs implements WsLike {
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  sent: Array<Record<string, unknown>> = [];
  constructor(public url: string) {}
  send(d: string) { this.sent.push(JSON.parse(d)); }
  close() {}
  open() { this.onopen?.(); }
  push(m: object) { this.onmessage?.({ data: JSON.stringify(m) }); }
  drop(code: number) { this.onclose?.({ code }); }
}

const dest = { destination: null, dropoff: null, fare: null, prepaid: false };
const trip = { orderId: 'o1', status: 'assigned', address: 'a', pickup: { lat: 1, lon: 2 }, observation: null, payment: 'cash', scheduledAt: null };

function setup(over: { fix?: { lat: number; lon: number } | null; free?: boolean; last?: string | null; failMe?: () => boolean } = {}) {
  const sockets: FakeWs[] = [];
  const actions: Action[] = [];
  const urls: string[] = [];
  const onLogout = vi.fn();
  const fetchImpl = (async (url: string) => {
    urls.push(url);
    if (over.failMe?.()) throw new Error('red');
    const body = url.includes('/driver/me') ? { label: 'Auto 1', trip: null, sanctionedUntil: null } : [];
    return { ok: true, status: 200, json: async () => body } as Response;
  }) as unknown as typeof fetch;
  const c = new Conn({
    base: 'http://srv', token: 'tok', fetchImpl, onLogout,
    ws: (u) => { const w = new FakeWs(u); sockets.push(w); return w; },
    dispatch: (a) => actions.push(a),
    getFree: () => over.free ?? true,
    getFix: () => over.fix ?? null,
    getLastMessageAt: () => over.last ?? null,
  });
  return { c, sockets, actions, urls, onLogout };
}
const flush = () => vi.advanceTimersByTimeAsync(0);

describe('Conn', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('al abrir: online, estado, fix, me e history', async () => {
    const t = setup({ fix: { lat: 1, lon: 2 }, free: true });
    t.c.start(); t.sockets[0]!.open(); await flush();
    expect(t.sockets[0]!.url).toBe('ws://srv/ws?token=tok');
    expect(t.actions).toContainEqual({ t: 'conn', conn: 'online' });
    expect(t.sockets[0]!.sent).toEqual([{ t: 'state', state: 'free' }, { t: 'fix', lat: 1, lon: 2 }]);
    expect(t.urls).toEqual(['http://srv/driver/me', 'http://srv/messages?since=1970-01-01T00:00:00.000Z']);
    expect(t.actions).toContainEqual({ t: 'me', label: 'Auto 1', trip: null, sanctionedUntil: null });
    expect(t.actions).toContainEqual({ t: 'history', messages: [] });
  });

  it('sin fix envía solo el estado busy; since usa el último mensaje', async () => {
    const t = setup({ free: false, last: '2026-01-01T00:00:00.000Z' });
    t.c.start(); t.sockets[0]!.open(); await flush();
    expect(t.sockets[0]!.sent).toEqual([{ t: 'state', state: 'busy' }]);
    expect(t.urls[1]).toBe('http://srv/messages?since=2026-01-01T00:00:00.000Z');
  });

  it('trip_state de pedido desconocido pide /driver/me otra vez', async () => {
    const t = setup();
    t.c.start(); t.sockets[0]!.open(); await flush();
    t.urls.length = 0;
    t.sockets[0]!.push({ t: 'trip_state', orderId: 'zz', status: 'assigned', ...dest }); await flush();
    expect(t.urls).toEqual(['http://srv/driver/me']);
    expect(t.actions).toContainEqual({ t: 'server', msg: { t: 'trip_state', orderId: 'zz', status: 'assigned', ...dest } });
  });

  it('trip_state de la oferta conocida no pide me', async () => {
    const t = setup();
    t.c.start(); t.sockets[0]!.open(); await flush(); t.urls.length = 0;
    t.sockets[0]!.push({ t: 'offer', orderId: 'o1', address: 'a', pickup: trip.pickup, observation: null, payment: 'cash', scheduledAt: null, deadline: '' });
    t.sockets[0]!.push({ t: 'trip_state', orderId: 'o1', status: 'assigned', ...dest });
    t.sockets[0]!.push({ t: 'trip_state', orderId: 'o1', status: 'en_route', ...dest }); await flush();
    expect(t.urls).toEqual([]);
  });

  it('cierre 1006: offline y reintenta 1s, 2s, 4s con tope 10s; vuelve a 1s tras abrir', async () => {
    const t = setup();
    t.c.start();
    const waits = [1000, 2000, 4000, 8000, 10_000, 10_000];
    for (let i = 0; i < waits.length; i++) {
      t.sockets[i]!.drop(1006);
      expect(t.actions.at(-1)).toEqual({ t: 'conn', conn: 'offline' });
      await vi.advanceTimersByTimeAsync(waits[i]! - 1);
      expect(t.sockets).toHaveLength(i + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(t.sockets).toHaveLength(i + 2);
    }
    t.sockets[6]!.open(); await flush();
    t.sockets[6]!.drop(1006);
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.sockets).toHaveLength(8);
  });

  it('4401 y 4001 llaman onLogout y no reintentan', async () => {
    for (const code of [4401, 4001]) {
      const t = setup();
      t.c.start(); t.sockets[0]!.drop(code);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(t.onLogout).toHaveBeenCalledTimes(1);
      expect(t.sockets).toHaveLength(1);
    }
  });

  it('4000 despacha replaced y no reintenta', async () => {
    const t = setup();
    t.c.start(); t.sockets[0]!.drop(4000);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.actions.at(-1)).toEqual({ t: 'conn', conn: 'replaced' });
    expect(t.onLogout).not.toHaveBeenCalled();
    expect(t.sockets).toHaveLength(1);
  });

  it('send con el socket cerrado devuelve false sin lanzar', async () => {
    const t = setup();
    expect(t.c.send({ t: 'state', state: 'free' })).toBe(false);
    t.c.start(); t.sockets[0]!.open(); await flush();
    expect(t.c.send({ t: 'offer_reply', orderId: 'o1', accept: true })).toBe(true);
    t.sockets[0]!.drop(1006);
    expect(t.c.send({ t: 'offer_reply', orderId: 'o1', accept: true })).toBe(false);
  });

  it('resume reconecta ya con un socket nuevo, sin esperar el reintento; tras stop o replaced no hace nada', async () => {
    const t = setup();
    t.c.start(); t.sockets[0]!.open(); await flush();
    t.c.resume();
    expect(t.sockets).toHaveLength(2);
    t.sockets[1]!.drop(1006);
    t.c.resume();
    expect(t.sockets).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(12_000);
    expect(t.sockets).toHaveLength(3); // el reintento viejo quedó cancelado
    t.sockets[2]!.drop(4000);
    t.c.resume();
    t.c.stop(); t.c.resume();
    expect(t.sockets).toHaveLength(3);
  });

  it('25 s sin recibir nada: offline y reconecta; una señal de vida lo evita y no llega al estado', async () => {
    const t = setup();
    t.c.start(); t.sockets[0]!.open(); await flush();
    await vi.advanceTimersByTimeAsync(20_000);
    t.sockets[0]!.push({ t: 'ping' });
    expect(t.actions.some((a) => a.t === 'server')).toBe(false);
    await vi.advanceTimersByTimeAsync(24_999);
    expect(t.actions.at(-1)).not.toEqual({ t: 'conn', conn: 'offline' });
    await vi.advanceTimersByTimeAsync(1);
    expect(t.actions.at(-1)).toEqual({ t: 'conn', conn: 'offline' });
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.sockets).toHaveLength(2);
    t.c.stop(); await vi.advanceTimersByTimeAsync(60_000);
    expect(t.sockets).toHaveLength(2); // cerrada a propósito: no vigila más
  });

  it('si falla la consulta del viaje, la repite sin esperar otra reconexión; al cerrar deja de insistir', async () => {
    let down = true;
    const t = setup({ failMe: () => down });
    const me = () => t.urls.filter((u) => u.endsWith('/driver/me')).length;
    t.c.start(); t.sockets[0]!.open(); await flush();
    expect(me()).toBe(1);
    await vi.advanceTimersByTimeAsync(3000);
    expect(me()).toBe(2);
    down = false; await vi.advanceTimersByTimeAsync(3000);
    expect(t.actions).toContainEqual({ t: 'me', label: 'Auto 1', trip: null, sanctionedUntil: null });
    await vi.advanceTimersByTimeAsync(9000);
    expect(me()).toBe(3);
    down = true; t.sockets[0]!.push({ t: 'trip_state', orderId: 'zz', status: 'assigned', ...dest }); await flush();
    t.c.stop(); await vi.advanceTimersByTimeAsync(9000);
    expect(me()).toBe(4);
  });

  it('stop cancela el reintento pendiente', async () => {
    const t = setup();
    t.c.start(); t.sockets[0]!.drop(1006);
    t.c.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.sockets).toHaveLength(1);
  });
});
