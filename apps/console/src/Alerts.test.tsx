import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Alerts } from './Alerts';
import { apply, EMPTY, type Live } from './live';

afterEach(() => vi.unstubAllGlobals());
const now = new Date(2026, 0, 1, 12, 10);
const at = (min: number) => new Date(2026, 0, 1, 12, min).toISOString();
const alert = { id: 'a1', driverId: 'd1', label: 'Auto 1 · Juan', at: at(5), pos: { lat: 1, lon: 2 }, ackedAt: null, ackedBy: null, closedAt: null, closedBy: null, note: null };
const live: Live = {
  ...EMPTY,
  alerts: { a1: alert },
  moviles: { d1: { driverId: 'd1', label: 'Auto 1 · Juan', lastFix: { at: at(9), pos: { lat: 3, lon: 4 } } } as never },
  orders: { o1: { id: 'o1', driverId: 'd1', status: 'on_board', address: 'Mitre 100', destination: 'Terminal' } as never },
};
const stub = (r: object = { ok: true, status: 200, json: async () => ({}) }) => { const f = vi.fn().mockResolvedValue(r); vi.stubGlobal('fetch', f); return f; };
const show = (l: Live, onFocus = vi.fn()) => { render(<Alerts live={l} now={now} onFocus={onFocus} />); return onFocus; };

describe('Alerts', () => {
  it('sin alertas no muestra nada', () => {
    show(EMPTY);
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('dice quién, cuándo, en qué viaje y dónde', async () => {
    const onFocus = show(live);
    expect(screen.getByRole('alert')).toHaveTextContent('ALERTA · Auto 1 · Juan');
    expect(screen.getByText(/Avisó a las 12:05 · En viaje: Mitre 100 → Terminal · Última posición hace 1 min/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Ver en el mapa' }));
    expect(onFocus).toHaveBeenCalledWith({ lat: 3, lon: 4 });
  });

  it('atender avisa al servidor; sin atender no se puede cerrar', async () => {
    const f = stub();
    show(live);
    expect(screen.queryByRole('button', { name: 'Cerrar alerta' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Atendida' }));
    expect(f.mock.calls[0]![0]).toContain('/alerts/a1/ack');
  });

  it('cerrar exige contar qué pasó', async () => {
    const f = stub();
    show({ ...live, alerts: { a1: { ...alert, ackedAt: at(6), ackedBy: 'ana' } } });
    expect(screen.getByText('Atendida por ana a las 12:06')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar alerta' }));
    expect(f).not.toHaveBeenCalled();
    await userEvent.type(screen.getByLabelText('Qué pasó'), 'Falsa alarma');
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar alerta' }));
    expect(f.mock.calls[0]![0]).toContain('/alerts/a1/close');
    expect(JSON.parse(f.mock.calls[0]![1].body)).toEqual({ note: 'Falsa alarma' });
  });

  it('si otro operador la atendió antes, lo dice', async () => {
    stub({ ok: false, status: 409, json: async () => ({ error: 'already_acked' }) });
    show(live);
    await userEvent.click(screen.getByRole('button', { name: 'Atendida' }));
    expect(await screen.findByText('Ya la atendió otro operador')).toBeInTheDocument();
  });

  it('en vivo: aparece, se actualiza y se va al cerrarla', () => {
    const s = apply(EMPTY, { t: 'alert', alert });
    expect(s.alerts).toEqual({ a1: alert });
    expect(apply(s, { t: 'alert', alert: { ...alert, closedAt: at(8) } }).alerts).toEqual({});
  });
});
