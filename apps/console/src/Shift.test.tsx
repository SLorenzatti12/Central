import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Shift } from './Shift';

afterEach(() => vi.unstubAllGlobals());
const summary = { finishedAuto: 5, finishedManual: 2, cancelled: 1, stillManual: 3, scheduledPending: [{ id: 'o9', scheduledAt: '2026-01-01T15:00:00Z', address: 'Bv. Buenos Aires 100', observation: null }] };
const stub = (routes: Record<string, unknown>) => {
  const f = vi.fn(async (url: string) => ({ ok: true, status: 200, json: async () => routes[Object.keys(routes).find((k) => url.includes(k))!] }));
  vi.stubGlobal('fetch', f);
  return f;
};

describe('Shift', () => {
  it('al abrir muestra el último cierre', async () => {
    stub({ '/shift/last': { closure: { id: 'c1', closedAt: '2026-01-01T06:00:00Z', summary, lostItems: 'Paraguas', complaints: 'Ninguno', notes: 'Todo bien' } } });
    render(<Shift />);
    expect(await screen.findByText('Último cierre de turno')).toBeInTheDocument();
    expect(screen.getByText('Objetos perdidos: Paraguas')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Entendido' }));
    expect(screen.queryByText('Último cierre de turno')).toBeNull();
  });

  it('cerrar turno muestra Sin chofer y postea los tres textos', async () => {
    const f = stub({ '/shift/last': { closure: null }, '/shift/summary': { summary }, '/shift/close': {} });
    render(<Shift />);
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar turno' }));
    expect(await screen.findByText('Sin chofer: 3')).toBeInTheDocument();
    expect(screen.getByText(/Bv. Buenos Aires 100/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Objetos perdidos'), 'Llaves');
    await userEvent.type(screen.getByLabelText('Reclamos'), 'Uno');
    await userEvent.type(screen.getByLabelText('Observaciones'), 'Nada');
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar cierre' }));
    const call = f.mock.calls.find((c) => c[0].includes('/shift/close'))! as unknown as [string, { body: string }];
    expect(JSON.parse(call[1].body)).toEqual({ lostItems: 'Llaves', complaints: 'Uno', notes: 'Nada' });
    expect(await screen.findByText('Turno cerrado')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
