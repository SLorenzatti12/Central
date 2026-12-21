import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError, Offline } from './api';
import { OrderForm } from './OrderForm';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), api: apiMock }));

const P = { lat: -31.43, lon: -62.08 };
const props = { pick: null, onPickRequest: () => {}, onPickClear: () => {}, online: true };
const posts = () => apiMock.mock.calls.filter((c) => c[0] === 'POST');

beforeEach(() => {
  apiMock.mockReset();
  localStorage.clear();
});

describe('OrderForm', () => {
  it('dirección no encontrada: con un punto marcado se carga igual', async () => {
    apiMock.mockImplementation(async (m: string) => (m === 'GET' ? [] : {}));
    render(<OrderForm {...props} pick={P} />);
    await userEvent.type(screen.getByLabelText('Dirección'), 'Calle Inventada 1');
    await userEvent.click(screen.getByRole('button', { name: 'Buscar' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cargar pedido' }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    const body = posts()[0]![2];
    expect(body.pickup).toEqual(P);
    expect(body.address).toBe('Calle Inventada 1');
    expect(body.channel).toBe('phone');
  });

  it('sin red guarda en outbox y reenvía con el mismo id al volver', async () => {
    apiMock.mockRejectedValueOnce(new Offline()).mockResolvedValue({});
    const { rerender } = render(<OrderForm {...props} pick={P} />);
    await userEvent.type(screen.getByLabelText('Dirección'), 'Rivadavia 100');
    await userEvent.click(screen.getByRole('button', { name: 'Cargar pedido' }));
    expect(await screen.findByText('Sin conexión: se enviará al volver')).toBeInTheDocument();
    const id = posts()[0]![2].id;
    expect(JSON.parse(localStorage.getItem('central.outbox')!)).toHaveLength(1);
    rerender(<OrderForm {...props} pick={P} online={false} />);
    rerender(<OrderForm {...props} pick={P} online />);
    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(posts()[1]![2].id).toBe(id);
    await waitFor(() => expect(JSON.parse(localStorage.getItem('central.outbox')!)).toHaveLength(0));
  });

  it('teléfono sugiere direcciones anteriores', async () => {
    apiMock.mockResolvedValue([{ address: 'Belgrano 5', pickup: P }]);
    render(<OrderForm {...props} />);
    await userEvent.type(screen.getByLabelText('Teléfono'), '3564123456');
    await userEvent.tab();
    await userEvent.click(await screen.findByRole('button', { name: 'Belgrano 5' }));
    expect(screen.getByLabelText('Dirección')).toHaveValue('Belgrano 5');
    expect(screen.getByRole('button', { name: 'Cargar pedido' })).toBeEnabled();
  });

  it('botón deshabilitado sin punto', async () => {
    render(<OrderForm {...props} />);
    await userEvent.type(screen.getByLabelText('Dirección'), 'Algo 1');
    expect(screen.getByRole('button', { name: 'Cargar pedido' })).toBeDisabled();
  });

  it('flush con 502 conserva el pedido y lo reenvía después', async () => {
    apiMock.mockRejectedValueOnce(new Offline()).mockRejectedValueOnce(new ApiError(502, 'http_502')).mockResolvedValue({});
    const { rerender } = render(<OrderForm {...props} pick={P} />);
    await userEvent.type(screen.getByLabelText('Dirección'), 'Rivadavia 100');
    await userEvent.click(screen.getByRole('button', { name: 'Cargar pedido' }));
    await screen.findByText('Sin conexión: se enviará al volver');
    rerender(<OrderForm {...props} pick={P} online={false} />);
    rerender(<OrderForm {...props} pick={P} online />);
    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(JSON.parse(localStorage.getItem('central.outbox')!)).toHaveLength(1);
    rerender(<OrderForm {...props} pick={P} online={false} />);
    rerender(<OrderForm {...props} pick={P} online />);
    await waitFor(() => expect(posts()).toHaveLength(3));
    expect(posts()[2]![2].id).toBe(posts()[0]![2].id);
    await waitFor(() => expect(JSON.parse(localStorage.getItem('central.outbox')!)).toHaveLength(0));
    expect(await screen.findByText('Pedido cargado')).toBeInTheDocument();
  });

  it('flush con outside_city descarta y avisa', async () => {
    apiMock.mockRejectedValueOnce(new Offline()).mockRejectedValueOnce(new ApiError(400, 'outside_city'));
    const { rerender } = render(<OrderForm {...props} pick={P} />);
    await userEvent.type(screen.getByLabelText('Dirección'), 'Lejos 1');
    await userEvent.click(screen.getByRole('button', { name: 'Cargar pedido' }));
    await screen.findByText('Sin conexión: se enviará al volver');
    rerender(<OrderForm {...props} pick={P} online={false} />);
    rerender(<OrderForm {...props} pick={P} online />);
    expect(await screen.findByText('No se pudo cargar el pedido "Lejos 1": El punto está fuera de San Francisco')).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('central.outbox')!)).toHaveLength(0);
  });

  it('doble clic en Cargar pedido manda un solo POST', async () => {
    let done!: () => void;
    apiMock.mockImplementation((m: string) => (m === 'POST' ? new Promise((r) => { done = () => r({}); }) : Promise.resolve([])));
    render(<OrderForm {...props} pick={P} />);
    await userEvent.type(screen.getByLabelText('Dirección'), 'Mitre 1');
    const b = screen.getByRole('button', { name: 'Cargar pedido' });
    await userEvent.dblClick(b);
    expect(b).toBeDisabled();
    expect(posts()).toHaveLength(1);
    done();
    expect(await screen.findByText('Pedido cargado')).toBeInTheDocument();
  });
});
