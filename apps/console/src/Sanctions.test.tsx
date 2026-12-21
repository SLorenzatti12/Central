import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EMPTY, type Live } from './live';
import { Sanctions } from './Sanctions';

afterEach(() => vi.unstubAllGlobals());
const live: Live = {
  ...EMPTY,
  moviles: { d1: { driverId: 'd1', label: 'Móvil 7' } as never },
  sanctions: { s1: { id: 's1', driverId: 'd1', from: '2026-01-01T12:00:00Z', until: '2026-01-01T12:30:00Z', kind: 'auto', reason: 'Rechazos', createdBy: 'x', liftedAt: null } },
};
const ok = () => vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });

describe('Sanctions', () => {
  it('sancionar sin motivo no postea', async () => {
    const f = ok();
    vi.stubGlobal('fetch', f);
    render(<Sanctions live={live} />);
    await userEvent.selectOptions(screen.getByLabelText('Móvil'), 'd1');
    await userEvent.click(screen.getByRole('button', { name: 'Sancionar' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Indicá el motivo');
    expect(f).not.toHaveBeenCalled();
  });

  it('sancionar con motivo postea', async () => {
    const f = ok();
    vi.stubGlobal('fetch', f);
    render(<Sanctions live={live} />);
    await userEvent.selectOptions(screen.getByLabelText('Móvil'), 'd1');
    await userEvent.type(screen.getByLabelText('Motivo'), 'Mala conducta');
    await userEvent.click(screen.getByRole('button', { name: 'Sancionar' }));
    expect(f.mock.calls[0]![0]).toContain('/sanctions');
    expect(JSON.parse(f.mock.calls[0]![1].body)).toEqual({ driverId: 'd1', minutes: 30, reason: 'Mala conducta' });
  });

  it('levantar postea lift', async () => {
    const f = ok();
    vi.stubGlobal('fetch', f);
    render(<Sanctions live={live} />);
    expect(screen.getByText(/Automática/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Levantar' }));
    expect(f.mock.calls[0]![0]).toContain('/sanctions/s1/lift');
  });
});
