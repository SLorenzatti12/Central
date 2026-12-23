import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EMPTY, type Live } from './live';
import { Orders, waitLabel } from './Orders';

const NOW = new Date('2026-12-21T12:00:00.000Z');
const order = (id: string, status: string, createdAt: string, extra = {}) =>
  ({ id, status, address: `Calle ${id}`, observation: null, filters: [], payment: 'cash', channel: 'phone', scheduledAt: null, driverId: null, offerDeadline: null, createdAt, everManual: false, distanceM: null, startedAt: null, createdByName: null, priority: false, destination: null, dropoff: null, fare: null, finalFare: null, ...extra }) as never;
const liveOf = (orders: unknown[], moviles = {}): Live => ({ ...EMPTY, moviles, orders: Object.fromEntries((orders as { id: string }[]).map((o) => [o.id, o])) as never });
const reply = (body: unknown, status = 200) => vi.fn().mockResolvedValue({ ok: status < 400, status, json: async () => body });

afterEach(() => vi.unstubAllGlobals());

describe('waitLabel', () => {
  it('m:ss bajo una hora y h:mm:ss desde una hora', () => {
    expect(waitLabel('2026-12-21T11:58:55.000Z', NOW)).toBe('1:05');
    expect(waitLabel('2026-12-21T10:57:55.000Z', NOW)).toBe('1:02:05');
  });
});

describe('Orders', () => {
  it('activos muestra Distancia, Salida y Operador; manual sólo Operador', () => {
    const salida = new Date(2026, 11, 21, 14, 5).toISOString();
    render(<Orders live={liveOf([
      order('m', 'manual', '2026-12-21T11:59:00.000Z', { createdByName: 'bea' }),
      order('r', 'en_route', '2026-12-21T11:00:00.000Z', { distanceM: 1250, startedAt: salida, createdByName: 'ana' }),
    ])} now={NOW} />);
    const [manual, activos] = screen.getAllByRole('table');
    const heads = (t: HTMLElement) => within(t).getAllByRole('columnheader').map((h) => h.textContent);
    expect(heads(activos!)).toEqual(expect.arrayContaining(['Distancia', 'Salida', 'Operador']));
    expect(heads(manual!)).toContain('Operador');
    expect(heads(manual!)).not.toContain('Distancia');
    expect(heads(manual!)).not.toContain('Salida');
    expect(within(activos!).getByText('1,3 km')).toBeInTheDocument();
    expect(within(activos!).getByText('14:05')).toBeInTheDocument();
    expect(within(activos!).getByText('ana')).toBeInTheDocument();
    expect(within(manual!).getByText('bea')).toBeInTheDocument();
  });


  it('manual arriba, el más viejo primero, con alarma; sin manual no hay alarma', () => {
    const l = liveOf([
      order('nuevo', 'manual', '2026-12-21T11:59:00.000Z'),
      order('viejo', 'manual', '2026-12-21T11:50:00.000Z'),
      order('ruta', 'en_route', '2026-12-21T11:00:00.000Z', { driverId: 'd1' }),
    ], { d1: { driverId: 'd1', label: 'Móvil 7' } });
    const { rerender } = render(<Orders live={l} now={NOW} />);
    expect(screen.getByRole('heading', { name: 'Despacho manual' })).toHaveClass('alarma');
    const text = document.body.textContent!;
    expect(text.indexOf('Calle viejo')).toBeLessThan(text.indexOf('Calle nuevo'));
    expect(text.indexOf('Calle nuevo')).toBeLessThan(text.indexOf('Calle ruta'));
    expect(screen.getByText('10:00')).toBeInTheDocument();
    expect(screen.getByText(/En camino/)).toBeInTheDocument();
    expect(screen.getByText(/Móvil 7/)).toBeInTheDocument();
    rerender(<Orders live={liveOf([order('ruta', 'en_route', '2026-12-21T11:00:00.000Z')])} now={NOW} />);
    expect(screen.getByRole('heading', { name: 'Despacho manual' })).not.toHaveClass('alarma');
  });

  it('muestra importe y destino; sin ninguno no agrega la línea', () => {
    render(<Orders live={liveOf([
      order('a', 'en_route', '2026-12-21T11:00:00.000Z', { fare: 6270, destination: 'Terminal' }),
      order('b', 'manual', '2026-12-21T11:00:00.000Z', { fare: 2200 }),
      order('c', 'manual', '2026-12-21T11:00:00.000Z'),
    ])} now={NOW} />);
    expect(screen.getAllByText(/→/).map((e) => e.textContent)).toEqual(['→ $\u00a02.200', '→ Terminal · $\u00a06.270']);
  });

  it('un pedido con prioridad va primero en su tabla y muestra PRIORIDAD', () => {
    render(<Orders live={liveOf([
      order('viejo', 'manual', '2026-12-21T11:50:00.000Z'),
      order('urgente', 'manual', '2026-12-21T11:59:00.000Z', { priority: true }),
    ])} now={NOW} />);
    const text = document.body.textContent!;
    expect(text.indexOf('Calle urgente')).toBeLessThan(text.indexOf('Calle viejo'));
    expect(screen.getAllByText('PRIORIDAD')).toHaveLength(1);
  });

  it('asignar muestra candidatos ordenados y postea el elegido', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ candidates: [{ driverId: 'a', label: 'Móvil A', etaSec: 125 }, { driverId: 'b', label: 'Móvil B', etaSec: null }], degraded: true }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({}) });
    vi.stubGlobal('fetch', f);
    render(<Orders live={liveOf([order('o1', 'manual', '2026-12-21T11:59:00.000Z')])} now={NOW} />);
    await userEvent.click(screen.getByRole('button', { name: 'Asignar' }));
    expect(await screen.findByText(/ETA aproximada/)).toBeInTheDocument();
    const btns = screen.getAllByRole('button', { name: /Móvil/ });
    expect(btns.map((b) => b.textContent)).toEqual(['Móvil A · 2 min', 'Móvil B · sin ETA']);
    await userEvent.click(btns[1]!);
    const [url, init] = f.mock.calls[1]!;
    expect(url).toContain('/orders/o1/assign');
    expect(JSON.parse(init.body)).toEqual({ driverId: 'b' });
  });

  it('cancelar exige motivo', async () => {
    const f = reply({});
    vi.stubGlobal('fetch', f);
    render(<Orders live={liveOf([order('o1', 'manual', '2026-12-21T11:59:00.000Z')])} now={NOW} />);
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar cancelación' }));
    expect(f).not.toHaveBeenCalled();
    await userEvent.type(screen.getByLabelText('Motivo'), 'cliente se fue');
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar cancelación' }));
    expect(f.mock.calls[0]![0]).toContain('/orders/o1/cancel');
    expect(JSON.parse(f.mock.calls[0]![1].body)).toEqual({ reason: 'cliente se fue' });
  });

  it('historial muestra los eventos en español y un error 409 se muestra sin romper', async () => {
    vi.stubGlobal('fetch', reply([{ at: '2026-12-21T12:00:00.000Z', event: { type: 'to_manual' }, actor: 'sistema' }]));
    render(<Orders live={liveOf([order('o1', 'assigned', '2026-12-21T11:59:00.000Z')])} now={NOW} />);
    await userEvent.click(screen.getByRole('button', { name: 'Historial' }));
    const row = await screen.findByText(/A manual/);
    expect(within(row.closest('li')!).getByText(/\d\d:\d\d:\d\d/)).toBeInTheDocument();
    vi.stubGlobal('fetch', reply({ error: 'order_not_cancellable' }, 409));
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    await userEvent.type(screen.getByLabelText('Motivo'), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar cancelación' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('El pedido ya cambió de estado');
  });

  it('historial: Sistema, el móvil por su nombre y Central, nunca un UUID', async () => {
    vi.stubGlobal('fetch', reply([
      { at: '2026-12-21T12:00:00.000Z', event: { type: 'created' }, actor: 'system' },
      { at: '2026-12-21T12:01:00.000Z', event: { type: 'accept' }, actor: 'd1' },
      { at: '2026-12-21T12:02:00.000Z', event: { type: 'cancel' }, actor: 'b1c2-uuid' },
    ]));
    render(<Orders live={liveOf([order('o1', 'assigned', '2026-12-21T11:59:00.000Z')], { d1: { driverId: 'd1', label: 'Móvil 7' } })} now={NOW} />);
    await userEvent.click(screen.getByRole('button', { name: 'Historial' }));
    expect(await screen.findByText(/Creado \(Sistema\)/)).toBeInTheDocument();
    expect(screen.getByText(/Aceptado \(Móvil 7\)/)).toBeInTheDocument();
    expect(screen.getByText(/Cancelado \(Central\)/)).toBeInTheDocument();
  });

  it('asignar: sin candidatos avisa y una ETA menor a un minuto no dice 0 min', async () => {
    vi.stubGlobal('fetch', reply({ candidates: [], degraded: false }));
    const { unmount } = render(<Orders live={liveOf([order('o1', 'manual', '2026-12-21T11:59:00.000Z')])} now={NOW} />);
    await userEvent.click(screen.getByRole('button', { name: 'Asignar' }));
    expect(await screen.findByText('Sin candidatos')).toBeInTheDocument();
    unmount();
    vi.stubGlobal('fetch', reply({ candidates: [], degraded: false, excluded: { busy: 2, no_signal: 1, filters: 3 } }));
    const f = render(<Orders live={liveOf([order('o1', 'manual', '2026-12-21T11:59:00.000Z', { filters: ['transfer', 'ac'] })])} now={NOW} />);
    await userEvent.click(screen.getByRole('button', { name: 'Asignar' }));
    expect(await screen.findByText('Sin candidatos: 2 ocupados, 1 sin señal, 3 no cumplen los filtros (Transferencia, Aire acondicionado)')).toBeInTheDocument();
    f.unmount();
    vi.stubGlobal('fetch', reply({ candidates: [], degraded: false, excluded: { offering: 1, sanctioned: 1, disconnected: 2 } }));
    const g = render(<Orders live={liveOf([order('o1', 'manual', '2026-12-21T11:59:00.000Z')])} now={NOW} />);
    await userEvent.click(screen.getByRole('button', { name: 'Asignar' }));
    expect(await screen.findByText('Sin candidatos: 2 desconectados, 1 con una oferta pendiente, 1 sancionado')).toBeInTheDocument();
    g.unmount();
    vi.stubGlobal('fetch', reply({ candidates: [], degraded: false, excluded: {} }));
    const h = render(<Orders live={liveOf([order('o1', 'manual', '2026-12-21T11:59:00.000Z')])} now={NOW} />);
    await userEvent.click(screen.getByRole('button', { name: 'Asignar' }));
    expect(await screen.findByText('Sin candidatos: no hay móviles conectados')).toBeInTheDocument();
    h.unmount();
    vi.stubGlobal('fetch', reply({ candidates: [{ driverId: 'a', label: 'Móvil A', etaSec: 20 }], degraded: false }));
    render(<Orders live={liveOf([order('o1', 'manual', '2026-12-21T11:59:00.000Z')])} now={NOW} />);
    await userEvent.click(screen.getByRole('button', { name: 'Asignar' }));
    expect(await screen.findByRole('button', { name: 'Móvil A · <1 min' })).toBeInTheDocument();
  });

  it('un programado de otro día muestra fecha y hora', () => {
    const at = new Date(2026, 11, 22, 10, 0).toISOString();
    render(<Orders live={liveOf([order('o1', 'scheduled', '2026-12-21T11:59:00.000Z', { scheduledAt: at })])} now={new Date(2026, 11, 21, 9, 0)} />);
    expect(screen.getByText(/22\/12 10:00/)).toBeInTheDocument();
  });
});
