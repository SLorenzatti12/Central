import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EMPTY, clearQueueConfirm, type Live } from './live';
import { QueueConfirm } from './QueueConfirm';

afterEach(() => vi.unstubAllGlobals());
const live = (extra: Partial<Live> = {}): Live => ({
  ...EMPTY, moviles: { d1: { driverId: 'd1', label: 'Móvil 7' } as never }, orders: { o1: { status: 'pending' } as never }, queueConfirm: { orderId: 'o1', driverId: 'd1' }, ...extra,
});

describe('QueueConfirm', () => {
  it('No postea present:false y cierra el modal', async () => {
    const f = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
    vi.stubGlobal('fetch', f);
    const dispatchLocal = vi.fn();
    render(<QueueConfirm live={live()} dispatchLocal={dispatchLocal} />);
    expect(screen.getByText('¿El móvil Móvil 7 sigue en la central?')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'No' }));
    expect(f.mock.calls[0]![0]).toContain('/orders/o1/queue-confirm');
    expect(JSON.parse(f.mock.calls[0]![1].body)).toEqual({ driverId: 'd1', present: false });
    expect(dispatchLocal).toHaveBeenCalledWith(clearQueueConfirm);
  });

  it('si el pedido ya no está activo no se muestra y se limpia', () => {
    const dispatchLocal = vi.fn();
    render(<QueueConfirm live={live({ orders: {} })} dispatchLocal={dispatchLocal} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(dispatchLocal).toHaveBeenCalledWith(clearQueueConfirm);
  });

  it('si el pedido pasó a manual no se muestra y se limpia', () => {
    const dispatchLocal = vi.fn();
    render(<QueueConfirm live={live({ orders: { o1: { status: 'manual' } as never } })} dispatchLocal={dispatchLocal} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(dispatchLocal).toHaveBeenCalledWith(clearQueueConfirm);
  });

  it('un 409 al responder limpia el diálogo', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 409, json: async () => ({ error: 'not_pending' }) }));
    const dispatchLocal = vi.fn();
    render(<QueueConfirm live={live()} dispatchLocal={dispatchLocal} />);
    await userEvent.click(screen.getByRole('button', { name: 'Sí' }));
    await waitFor(() => expect(dispatchLocal).toHaveBeenCalledWith(clearQueueConfirm));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
