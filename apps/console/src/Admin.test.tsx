import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Admin } from './Admin';
import { ApiError, api } from './api';

vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), api: vi.fn() }));
const mock = vi.mocked(api);
const cfg = { offerTimeoutSec: 30, scheduledLeadMin: 30, signalLostAfterSec: 90, autoSanctionThreshold: 3, autoSanctionWindowMin: 60, autoSanctionDurationMin: 30, fareBase: 2200, fareBlock: 1100, farePartialPct: 70, centralZone: [] };

beforeEach(() => {
  mock.mockReset();
  mock.mockImplementation((m: string, path: string) =>
    Promise.resolve(path === '/admin/vehicles' ? [{ id: 'v1', plate: 'AA1', label: 'Auto 1', attrs: [], active: true }] : path === '/admin/config' ? cfg : []) as never);
});

const view = (name: string) => userEvent.click(screen.getByRole('button', { name }));

describe('Admin', () => {
  it('crear chofer postea usuario, nombre, contraseña y autos', async () => {
    render(<Admin onPickRequest={() => {}} />);
    await userEvent.type(screen.getByLabelText('Usuario'), 'juan');
    await userEvent.type(screen.getByLabelText('Nombre'), 'Juan');
    await userEvent.type(screen.getByLabelText('Contraseña'), 'secreto1');
    await userEvent.click(await screen.findByLabelText('Auto 1 (AA1)'));
    await userEvent.click(screen.getByRole('button', { name: 'Guardar chofer' }));
    expect(mock).toHaveBeenCalledWith('POST', '/admin/drivers', { username: 'juan', name: 'Juan', password: 'secreto1', attrs: [], vehicleIds: ['v1'], active: true });
  });

  it('cambiar de vista no pierde lo que se estaba cargando', async () => {
    render(<Admin onPickRequest={() => {}} />);
    await userEvent.type(screen.getByLabelText('Usuario'), 'juan');
    await view('Autos');
    expect(screen.queryByRole('button', { name: 'Guardar chofer' })).toBeNull();
    await view('Choferes');
    expect(screen.getByLabelText('Usuario')).toHaveValue('juan');
  });

  it('si no puede cargar lo avisa y reintenta solo', async () => {
    let down = true;
    const ok = mock.getMockImplementation()!;
    mock.mockImplementation((m, path) => (down ? Promise.reject(new ApiError(500, 'x')) : ok(m, path)));
    vi.useFakeTimers();
    try {
      render(<Admin onPickRequest={() => {}} />);
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(screen.getAllByText('No se pudo cargar. Reintentando…').length).toBeGreaterThan(0);
      down = false;
      await act(() => vi.advanceTimersByTimeAsync(3000));
      expect(screen.queryByText('No se pudo cargar. Reintentando…')).toBeNull();
      expect(screen.getByLabelText('Auto 1 (AA1)')).toBeInTheDocument();
    } finally { vi.useRealTimers(); }
  });

  it('409 muestra Ya existe', async () => {
    mock.mockImplementation((m: string, path: string) =>
      m === 'POST' ? Promise.reject(new ApiError(409, 'duplicate')) : Promise.resolve((path === '/admin/config' ? cfg : []) as never));
    render(<Admin onPickRequest={() => {}} />);
    await view('Autos');
    await userEvent.type(screen.getByLabelText('Patente'), 'AA1');
    await userEvent.type(screen.getByLabelText('Etiqueta'), 'Auto 1');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar auto' }));
    expect(await screen.findByText('Ya existe')).toBeInTheDocument();
  });

  it('guardar parámetros hace PUT /admin/config sólo con los campos cambiados', async () => {
    render(<Admin onPickRequest={() => {}} />);
    await view('Parámetros');
    const f = await screen.findByLabelText('Segundos de oferta');
    await userEvent.clear(f);
    await userEvent.type(f, '45');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar parámetros' }));
    expect(mock).toHaveBeenCalledWith('PUT', '/admin/config', { offerTimeoutSec: 45 });
  });

  it('la tarifa se edita en parámetros', async () => {
    render(<Admin onPickRequest={() => {}} />);
    await view('Parámetros');
    const f = await screen.findByLabelText('Precio por cuadra ($)');
    expect(f).toHaveValue(1100);
    await userEvent.clear(f);
    await userEvent.type(f, '1300');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar parámetros' }));
    expect(mock).toHaveBeenCalledWith('PUT', '/admin/config', { fareBlock: 1300 });
  });

  it('marcar zona junta 4 puntos y los envía como centralZone', async () => {
    let h: ((p: { lat: number; lon: number }) => boolean) | undefined;
    render(<Admin onPickRequest={(x) => { h = x; }} />);
    await view('Parámetros');
    await screen.findByLabelText('Segundos de oferta');
    await userEvent.click(screen.getByRole('button', { name: 'Marcar zona' }));
    const keep = [0, 1, 2, 3].map((i) => { let r = false; act(() => { r = h!({ lat: i, lon: i }); }); return r; });
    expect(keep).toEqual([true, true, true, false]);
    await userEvent.click(screen.getByRole('button', { name: 'Guardar parámetros' }));
    expect(mock).toHaveBeenCalledWith('PUT', '/admin/config', { centralZone: [0, 1, 2, 3].map((i) => ({ lat: i, lon: i })) });
  });

  it('el filtro de lugares consulta /places?q=', async () => {
    render(<Admin onPickRequest={() => {}} />);
    await view('Lugares');
    await userEvent.type(screen.getByLabelText('Buscar lugar'), 'ter');
    expect(mock).toHaveBeenCalledWith('GET', '/places?q=ter');
  });

  it('un valor no entero muestra Valor inválido y no envía', async () => {
    render(<Admin onPickRequest={() => {}} />);
    await view('Parámetros');
    const f = await screen.findByLabelText('Segundos de oferta');
    await userEvent.clear(f);
    await userEvent.type(f, '4.5');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar parámetros' }));
    expect(await screen.findByText('Valor inválido')).toBeInTheDocument();
    expect(mock.mock.calls.filter((c) => c[0] !== 'GET')).toHaveLength(0);
  });

  it('un campo numérico vacío es inválido, no 0', async () => {
    render(<Admin onPickRequest={() => {}} />);
    await view('Parámetros');
    await userEvent.clear(await screen.findByLabelText('Segundos de oferta'));
    await userEvent.click(screen.getByRole('button', { name: 'Guardar parámetros' }));
    expect(await screen.findByText('Valor inválido')).toBeInTheDocument();
    expect(mock).not.toHaveBeenCalledWith('PUT', '/admin/config', expect.anything());
  });
});
