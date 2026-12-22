import { afterEach, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { EMPTY, type Live } from './live';
import { StatusBar } from './StatusBar';

afterEach(() => { vi.unstubAllGlobals(); sessionStorage.clear(); });

it('muestra la operadora de la sesión', () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ summary: { finishedAuto: 0, finishedManual: 0 } }) }));
  sessionStorage.setItem('central.token', 't');
  sessionStorage.setItem('central.role', 'operator');
  sessionStorage.setItem('central.user', 'ana');
  render(<StatusBar live={EMPTY} now={new Date()} />);
  expect(screen.getByText('Operadora: ana')).toBeInTheDocument();
});

it('sin usuario en la sesión no muestra la operadora', () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ summary: { finishedAuto: 0, finishedManual: 0 } }) }));
  sessionStorage.setItem('central.token', 't');
  sessionStorage.setItem('central.role', 'operator');
  render(<StatusBar live={EMPTY} now={new Date()} />);
  expect(screen.queryByText(/Operadora/)).toBeNull();
});

it('cuenta pedidos y móviles del estado en vivo y muestra los viajes del turno', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ summary: { finishedAuto: 4, finishedManual: 2 } }) }));
  const m = (id: string, x: object) => ({ driverId: id, connected: true, signal: true, state: 'free', sanctioned: false, ...x });
  const live: Live = {
    ...EMPTY,
    orders: { a: { status: 'manual' }, b: { status: 'en_route' }, c: { status: 'scheduled' }, d: { status: 'offered' } } as never,
    moviles: { 1: m('1', {}), 2: m('2', {}), 3: m('3', { state: 'busy' }), 4: m('4', { signal: false }) } as never,
  };
  render(<StatusBar live={live} now={new Date()} />);
  expect(screen.getByText('Manual: 1')).toBeInTheDocument();
  expect(screen.getByText('Activos: 2')).toBeInTheDocument();
  expect(screen.getByText('Programados: 1')).toBeInTheDocument();
  expect(screen.getByText('Móviles libres: 2 · ocupados: 1 · sin señal: 1')).toBeInTheDocument();
  expect(await screen.findByText('Viajes del turno: 6')).toBeInTheDocument();
});
