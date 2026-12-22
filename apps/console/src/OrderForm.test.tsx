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
    await userEvent.type(screen.getByLabelText('Calle'), 'Calle Inventada 1');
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
    await userEvent.type(screen.getByLabelText('Calle'), 'Rivadavia 100');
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
    expect(screen.getByLabelText('Calle')).toHaveValue('Belgrano');
    expect(screen.getByLabelText('Número')).toHaveValue('5');
    expect(screen.getByRole('button', { name: 'Cargar pedido' })).toBeEnabled();
  });

  it('botón deshabilitado sin punto', async () => {
    render(<OrderForm {...props} />);
    await userEvent.type(screen.getByLabelText('Calle'), 'Algo 1');
    expect(screen.getByRole('button', { name: 'Cargar pedido' })).toBeDisabled();
  });

  it('flush con 502 conserva el pedido y lo reenvía después', async () => {
    apiMock.mockRejectedValueOnce(new Offline()).mockRejectedValueOnce(new ApiError(502, 'http_502')).mockResolvedValue({});
    const { rerender } = render(<OrderForm {...props} pick={P} />);
    await userEvent.type(screen.getByLabelText('Calle'), 'Rivadavia 100');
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
    await userEvent.type(screen.getByLabelText('Calle'), 'Lejos 1');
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
    await userEvent.type(screen.getByLabelText('Calle'), 'Mitre 1');
    const b = screen.getByRole('button', { name: 'Cargar pedido' });
    await userEvent.dblClick(b);
    expect(b).toBeDisabled();
    expect(posts()).toHaveLength(1);
    done();
    expect(await screen.findByText('Pedido cargado')).toBeInTheDocument();
  });

  describe('calle, nota, prioridad y cantidad', () => {
    const route = (note: string | null = null, extra?: (m: string, p: string) => unknown) =>
      apiMock.mockImplementation(async (m: string, p: string) => {
        const x = extra?.(m, p);
        if (x !== undefined) return x;
        if (p.endsWith('/note')) return { note: m === 'GET' ? note : null };
        return m === 'GET' ? [] : {};
      });
    const calls = (m: string, prefix: string) => apiMock.mock.calls.filter((c) => c[0] === m && String(c[1]).startsWith(prefix));

    it('arma address con calle y número; Buscar geocodifica ambos', async () => {
      route();
      render(<OrderForm {...props} pick={P} />);
      await userEvent.type(screen.getByLabelText('Calle'), 'Mitre');
      await userEvent.type(screen.getByLabelText('Número'), '100');
      await userEvent.click(screen.getByRole('button', { name: 'Buscar' }));
      expect(apiMock).toHaveBeenCalledWith('GET', '/geocode?q=Mitre%20100');
      await userEvent.click(screen.getByRole('button', { name: 'Cargar pedido' }));
      await waitFor(() => expect(posts()).toHaveLength(1));
      expect(posts()[0]![2].address).toBe('Mitre 100');
    });

    it('calle con número adentro y Número vacío: address sin espacio final', async () => {
      route();
      render(<OrderForm {...props} pick={P} />);
      await userEvent.type(screen.getByLabelText('Calle'), 'Bv. 25 de Mayo 1200');
      await userEvent.click(screen.getByRole('button', { name: 'Cargar pedido' }));
      await waitFor(() => expect(posts()).toHaveLength(1));
      expect(posts()[0]![2].address).toBe('Bv. 25 de Mayo 1200');
    });

    it('nota fija: se lee al salir de Teléfono, va en la observación y se guarda si cambió', async () => {
      route('Portón verde');
      render(<OrderForm {...props} pick={P} />);
      await userEvent.type(screen.getByLabelText('Teléfono'), '3564-123456');
      await userEvent.tab();
      expect(await screen.findByDisplayValue('Portón verde')).toBeInTheDocument();
      expect(calls('GET', '/clients/3564123456/note')).toHaveLength(1);
      await userEvent.type(screen.getByLabelText('Calle'), 'Mitre');
      await userEvent.type(screen.getByLabelText('Observación'), 'con perro');
      await userEvent.type(screen.getByLabelText('Nota fija del cliente'), ' y reja');
      await userEvent.click(screen.getByRole('button', { name: 'Cargar pedido' }));
      await waitFor(() => expect(posts()).toHaveLength(1));
      expect(calls('PUT', '/clients/3564123456/note')[0]![2]).toEqual({ note: 'Portón verde y reja' });
      expect(posts()[0]![2].observation).toBe('Portón verde y reja · con perro');
    });

    it('nota sin cambios no hace PUT; si el PUT falla el pedido se manda igual', async () => {
      route('Portón verde');
      const { unmount } = render(<OrderForm {...props} pick={P} />);
      await userEvent.type(screen.getByLabelText('Teléfono'), '3564123456');
      await userEvent.tab();
      await screen.findByDisplayValue('Portón verde');
      await userEvent.type(screen.getByLabelText('Calle'), 'Mitre');
      await userEvent.click(screen.getByRole('button', { name: 'Cargar pedido' }));
      await waitFor(() => expect(posts()).toHaveLength(1));
      expect(calls('PUT', '/clients')).toHaveLength(0);
      expect(posts()[0]![2].observation).toBe('Portón verde');
      unmount();
      apiMock.mockReset();
      route('x', (m) => { if (m === 'PUT') throw new ApiError(500, 'http_500'); return undefined; });
      render(<OrderForm {...props} pick={P} />);
      await userEvent.type(screen.getByLabelText('Teléfono'), '3564123456');
      await userEvent.type(screen.getByLabelText('Calle'), 'Mitre');
      await userEvent.type(screen.getByLabelText('Nota fija del cliente'), 'nueva');
      await userEvent.click(screen.getByRole('button', { name: 'Cargar pedido' }));
      await waitFor(() => expect(posts()).toHaveLength(1));
      expect(posts()[0]![2].observation).toBe('xnueva');
    });

    it('sin teléfono o con menos de 6 dígitos no hay llamadas a /clients', async () => {
      route();
      render(<OrderForm {...props} pick={P} />);
      await userEvent.click(screen.getByLabelText('Teléfono'));
      await userEvent.tab();
      await userEvent.type(screen.getByLabelText('Teléfono'), '12345');
      await userEvent.tab();
      await userEvent.type(screen.getByLabelText('Calle'), 'Mitre');
      await userEvent.type(screen.getByLabelText('Nota fija del cliente'), 'algo');
      await userEvent.click(screen.getByRole('button', { name: 'Cargar pedido' }));
      await waitFor(() => expect(posts()).toHaveLength(1));
      expect(calls('GET', '/clients')).toHaveLength(0);
      expect(calls('PUT', '/clients')).toHaveLength(0);
    });

    it('prioridad marcada manda priority true', async () => {
      route();
      render(<OrderForm {...props} pick={P} />);
      await userEvent.type(screen.getByLabelText('Calle'), 'Mitre');
      await userEvent.click(screen.getByLabelText('Prioridad'));
      await userEvent.click(screen.getByRole('button', { name: 'Cargar pedido' }));
      await waitFor(() => expect(posts()).toHaveLength(1));
      expect(posts()[0]![2].priority).toBe(true);
    });

    it('cantidad 3: tres POST con ids distintos y sufijo de móvil', async () => {
      route();
      render(<OrderForm {...props} pick={P} />);
      await userEvent.type(screen.getByLabelText('Calle'), 'Mitre');
      await userEvent.type(screen.getByLabelText('Observación'), 'obs');
      await userEvent.clear(screen.getByLabelText('Cantidad de móviles'));
      await userEvent.type(screen.getByLabelText('Cantidad de móviles'), '3');
      await userEvent.click(screen.getByRole('button', { name: 'Cargar pedido' }));
      await waitFor(() => expect(posts()).toHaveLength(3));
      expect(new Set(posts().map((c) => c[2].id)).size).toBe(3);
      expect(posts().map((c) => c[2].observation)).toEqual(['obs · (móvil 1 de 3)', 'obs · (móvil 2 de 3)', 'obs · (móvil 3 de 3)']);
    });

    it('cantidad 3 sin conexión deja 3 pedidos en la bandeja', async () => {
      route();
      render(<OrderForm {...props} pick={P} online={false} />);
      await userEvent.type(screen.getByLabelText('Calle'), 'Mitre');
      await userEvent.clear(screen.getByLabelText('Cantidad de móviles'));
      await userEvent.type(screen.getByLabelText('Cantidad de móviles'), '3');
      await userEvent.click(screen.getByRole('button', { name: 'Cargar pedido' }));
      await screen.findByText('Sin conexión: se enviará al volver');
      const box = JSON.parse(localStorage.getItem('central.outbox')!);
      expect(box).toHaveLength(3);
      expect(new Set(box.map((b: { id: string }) => b.id)).size).toBe(3);
    });
  });
});
