import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError, Offline } from './api';
import { OrderForm, savedOrders } from './OrderForm';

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

  it('Enter en una dirección sin ubicar busca; sin resultados o con falla lo dice, y Escape cierra', async () => {
    apiMock.mockResolvedValueOnce([]).mockRejectedValueOnce(new Offline());
    render(<OrderForm {...props} online={false} />);
    await userEvent.type(screen.getByLabelText('Calle'), 'Mitre{enter}');
    expect(await screen.findByText(/^Sin resultados/)).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByText(/^Sin resultados/)).toBeNull();
    await userEvent.type(screen.getByLabelText('Número'), '5{enter}');
    expect(apiMock).toHaveBeenLastCalledWith('GET', '/geocode?q=Mitre%205');
    expect(await screen.findByText(/^No se pudo buscar/)).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('Observación'));
    expect(screen.queryByText(/^No se pudo buscar/)).toBeNull();
  });

  it('elegir un resultado pone la calle y la altura en su campo; la cruz borra el origen', async () => {
    const clear = vi.fn();
    apiMock.mockResolvedValue([{ label: 'Belgrano 1500', pickup: P }, { label: 'Belgrano', pickup: P }]);
    render(<OrderForm {...props} online={false} onPickClear={clear} />);
    expect(screen.queryByRole('button', { name: 'Quitar origen' })).toBeNull();
    await userEvent.type(screen.getByLabelText('Calle'), 'belgrano');
    await userEvent.type(screen.getByLabelText('Número'), '1520{enter}');
    await userEvent.click(await screen.findByRole('button', { name: 'Belgrano 1500' }));
    expect(screen.getByLabelText('Calle')).toHaveValue('Belgrano');
    expect(screen.getByLabelText('Número')).toHaveValue('1500');
    clear.mockClear();
    await userEvent.click(screen.getByRole('button', { name: 'Quitar origen' }));
    expect(screen.getByLabelText('Calle')).toHaveValue('');
    expect(screen.getByLabelText('Calle')).toHaveFocus();
    expect(screen.getByLabelText('Número')).toHaveValue('');
    expect(screen.queryByText('Punto marcado')).toBeNull();
    expect(clear).toHaveBeenCalled();
  });

  it('si el resultado no trae altura, conserva la escrita y avisa que no es exacta', async () => {
    apiMock.mockResolvedValue([{ label: 'Belgrano', pickup: P }]);
    render(<OrderForm {...props} online={false} />);
    await userEvent.type(screen.getByLabelText('Calle'), 'belgrano');
    await userEvent.type(screen.getByLabelText('Número'), '1520{enter}');
    await userEvent.click(await screen.findByRole('button', { name: /^Belgrano.*sin altura exacta$/ }));
    expect(screen.getByLabelText('Calle')).toHaveValue('Belgrano');
    expect(screen.getByLabelText('Número')).toHaveValue('1520');
  });

  it('después de cargar, el cursor vuelve al teléfono para el próximo llamado', async () => {
    apiMock.mockResolvedValue({});
    render(<OrderForm {...props} pick={P} />);
    await userEvent.type(screen.getByLabelText('Calle'), 'Mitre 1{enter}');
    expect(await screen.findByText('Pedido cargado')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('Teléfono')).toHaveFocus());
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
      expect(calls('PUT', '/clients/3564123456/note')).toHaveLength(1);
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

    const note = () => screen.getByLabelText('Nota fija del cliente');
    const pending = () => {
      const rs: ((v: unknown) => void)[] = [];
      return { rs, extra: (m: string, p: string) => (m === 'GET' && p.endsWith('/note') ? new Promise((r) => { rs.push(r); }) : undefined) };
    };

    it('nota: la respuesta tardía no pisa lo escrito', async () => {
      const g = pending();
      route('x', g.extra);
      render(<OrderForm {...props} pick={P} />);
      await userEvent.type(screen.getByLabelText('Teléfono'), '3564123456');
      await userEvent.tab();
      await userEvent.type(note(), 'mía');
      g.rs[0]!({ note: 'vieja' });
      await new Promise((r) => setTimeout(r, 20));
      expect(note()).toHaveValue('mía');
    });

    it('nota: la respuesta de A que llega con el teléfono ya cambiado a B se ignora', async () => {
      const g = pending();
      route('x', g.extra);
      render(<OrderForm {...props} pick={P} />);
      await userEvent.type(screen.getByLabelText('Teléfono'), '3564111111');
      await userEvent.tab();
      await userEvent.click(screen.getByLabelText('Teléfono'));
      await userEvent.clear(screen.getByLabelText('Teléfono'));
      await userEvent.type(screen.getByLabelText('Teléfono'), '3564222222');
      g.rs[0]!({ note: 'de A' });
      await new Promise((r) => setTimeout(r, 20));
      expect(note()).toHaveValue('');
    });

    it('nota: la respuesta que llega después de cargar el pedido (reset) se ignora', async () => {
      const g = pending();
      route('x', g.extra);
      render(<OrderForm {...props} pick={P} />);
      await userEvent.type(screen.getByLabelText('Teléfono'), '3564123456');
      await userEvent.tab();
      await userEvent.type(screen.getByLabelText('Calle'), 'Mitre');
      await userEvent.click(screen.getByRole('button', { name: 'Cargar pedido' }));
      await waitFor(() => expect(posts()).toHaveLength(1));
      await waitFor(() => expect(screen.getByLabelText('Calle')).toHaveValue(''));
      g.rs[0]!({ note: 'tardía' });
      await new Promise((r) => setTimeout(r, 20));
      expect(note()).toHaveValue('');
    });

    it('nota de A no viaja ni se guarda para B si se envía con Enter sin salir del teléfono', async () => {
      route('de A');
      render(<OrderForm {...props} pick={P} />);
      await userEvent.type(screen.getByLabelText('Teléfono'), '3564111111');
      await userEvent.tab();
      await screen.findByDisplayValue('de A');
      await userEvent.type(screen.getByLabelText('Calle'), 'Mitre');
      await userEvent.clear(screen.getByLabelText('Teléfono'));
      await userEvent.type(screen.getByLabelText('Teléfono'), '3564222222{enter}');
      await waitFor(() => expect(posts()).toHaveLength(1));
      expect(posts()[0]![2].observation).toBeUndefined();
      expect(calls('PUT', '/clients')).toHaveLength(0);
    });

    it('nota de A no sobrevive si el teléfono se borra', async () => {
      route('de A');
      render(<OrderForm {...props} pick={P} />);
      await userEvent.type(screen.getByLabelText('Teléfono'), '3564111111');
      await userEvent.tab();
      await screen.findByDisplayValue('de A');
      await userEvent.clear(screen.getByLabelText('Teléfono'));
      expect(note()).toHaveValue('');
      await userEvent.type(screen.getByLabelText('Calle'), 'Mitre');
      await userEvent.click(screen.getByRole('button', { name: 'Cargar pedido' }));
      await waitFor(() => expect(posts()).toHaveLength(1));
      expect(posts()[0]![2].observation).toBeUndefined();
      expect(calls('PUT', '/clients')).toHaveLength(0);
    });

    it('con teléfono corto la nota escrita va en la observación y no se guarda', async () => {
      route(null);
      render(<OrderForm {...props} pick={P} />);
      await userEvent.type(screen.getByLabelText('Teléfono'), '123');
      await userEvent.type(note(), 'hola');
      await userEvent.type(screen.getByLabelText('Calle'), 'Mitre');
      await userEvent.click(screen.getByRole('button', { name: 'Cargar pedido' }));
      await waitFor(() => expect(posts()).toHaveLength(1));
      expect(posts()[0]![2].observation).toBe('hola');
      expect(calls('PUT', '/clients')).toHaveLength(0);
    });

    it('volver a salir del teléfono con el mismo número no pisa la nota escrita', async () => {
      route('x');
      render(<OrderForm {...props} pick={P} />);
      await userEvent.type(screen.getByLabelText('Teléfono'), '3564123456');
      await userEvent.tab();
      await screen.findByDisplayValue('x');
      await userEvent.type(note(), ' mía');
      await userEvent.click(screen.getByLabelText('Teléfono'));
      await userEvent.tab();
      expect(note()).toHaveValue('x mía');
      expect(calls('GET', '/clients/3564123456/note')).toHaveLength(1);
    });

    it('direcciones anteriores que llegan después del reset no reaparecen', async () => {
      let sug!: (v: unknown) => void;
      route(null, (m, p) => (m === 'GET' && p.startsWith('/suggest/') ? new Promise((r) => { sug = r; }) : undefined));
      render(<OrderForm {...props} pick={P} />);
      await userEvent.type(screen.getByLabelText('Teléfono'), '3564123456');
      await userEvent.tab();
      await userEvent.type(screen.getByLabelText('Calle'), 'Mitre');
      await userEvent.click(screen.getByRole('button', { name: 'Cargar pedido' }));
      await waitFor(() => expect(posts()).toHaveLength(1));
      await waitFor(() => expect(screen.getByLabelText('Calle')).toHaveValue(''));
      sug([{ address: 'Belgrano 5', pickup: P }]);
      await new Promise((r) => setTimeout(r, 20));
      expect(screen.queryByRole('button', { name: 'Belgrano 5' })).toBeNull();
    });

    it('nota: respuesta de otro teléfono se ignora y un GET fallido deja el campo vacío', async () => {
      route('de A');
      render(<OrderForm {...props} pick={P} />);
      await userEvent.type(screen.getByLabelText('Teléfono'), '3564111111');
      await userEvent.tab();
      await screen.findByDisplayValue('de A');
      apiMock.mockImplementation(async (m: string, p: string) => {
        if (p.endsWith('/note')) throw new ApiError(500, 'http_500');
        return m === 'GET' ? [] : {};
      });
      await userEvent.clear(screen.getByLabelText('Teléfono'));
      await userEvent.type(screen.getByLabelText('Teléfono'), '3564222222');
      await userEvent.tab();
      await waitFor(() => expect(calls('GET', '/clients/3564222222/note')).toHaveLength(1));
      expect(screen.getByLabelText('Nota fija del cliente')).toHaveValue('');
    });

    it('cantidad 3, falla el POST 2: no resetea y el reintento reusa los mismos ids', async () => {
      let fail = true;
      route(null, (m) => {
        if (m === 'POST' && fail && posts().length === 2) { fail = false; throw new ApiError(422, 'outside_city'); }
        return undefined;
      });
      render(<OrderForm {...props} pick={P} />);
      await userEvent.type(screen.getByLabelText('Calle'), 'Mitre');
      await userEvent.clear(screen.getByLabelText('Cantidad de móviles'));
      await userEvent.type(screen.getByLabelText('Cantidad de móviles'), '3');
      await userEvent.click(screen.getByRole('button', { name: 'Cargar pedido' }));
      expect(await screen.findByRole('status')).toHaveTextContent(/^Se cargaron 1 de 3: /);
      expect(screen.getByLabelText('Calle')).toHaveValue('Mitre');
      const first = posts().map((c) => c[2].id);
      expect(first).toHaveLength(2);
      await userEvent.click(screen.getByRole('button', { name: 'Cargar pedido' }));
      await waitFor(() => expect(posts()).toHaveLength(5));
      expect(posts().slice(2).map((c) => c[2].id)).toEqual([first[0], first[1], expect.any(String)]);
      expect(new Set(posts().map((c) => c[2].id)).size).toBe(3);
    });

    it('error del servidor: guarda el pedido solo, sin que haya que volver a cargarlo', async () => {
      let down = true;
      route(null, (m) => { if (m === 'POST' && down) throw new ApiError(500, 'http_500'); return undefined; });
      const { rerender } = render(<OrderForm {...props} pick={P} />);
      await userEvent.type(screen.getByLabelText('Calle'), 'Mitre');
      await userEvent.click(screen.getByRole('button', { name: 'Cargar pedido' }));
      await screen.findByText('Sin conexión: se enviará al volver');
      expect(screen.getByLabelText('Calle')).toHaveValue('');
      expect(savedOrders()).toBe(1);
      down = false;
      rerender(<OrderForm {...props} pick={P} online={false} />);
      rerender(<OrderForm {...props} pick={P} online />);
      await waitFor(() => expect(savedOrders()).toBe(0));
      expect(posts()[1]![2].id).toBe(posts()[0]![2].id);
    });

    it('un pedido que el servidor nunca acepta no traba a los que están detrás', async () => {
      localStorage.setItem('central.outbox', JSON.stringify([{ id: 'malo', address: 'A' }, { id: 'bueno', address: 'B' }]));
      apiMock.mockImplementation(async (m: string, _p: string, b?: { id: string }) => { if (m === 'POST' && b?.id === 'malo') throw new ApiError(500, 'http_500'); return []; });
      render(<OrderForm {...props} />);
      await waitFor(() => expect(JSON.parse(localStorage.getItem('central.outbox')!)).toEqual([{ id: 'malo', address: 'A' }]));
    });

    it('cantidad 3, Offline en el POST 2: la bandeja tiene sólo los pedidos 2 y 3', async () => {
      route(null, (m) => { if (m === 'POST' && posts().length === 2) throw new Offline(); return undefined; });
      render(<OrderForm {...props} pick={P} />);
      await userEvent.type(screen.getByLabelText('Calle'), 'Mitre');
      await userEvent.clear(screen.getByLabelText('Cantidad de móviles'));
      await userEvent.type(screen.getByLabelText('Cantidad de móviles'), '3');
      await userEvent.click(screen.getByRole('button', { name: 'Cargar pedido' }));
      await screen.findByText('Sin conexión: se enviará al volver');
      const box = JSON.parse(localStorage.getItem('central.outbox')!);
      const ids = posts().map((c) => c[2].id);
      expect(box.map((b: { id: string }) => b.id)).toEqual([ids[1], expect.any(String)]);
      expect(box.map((b: { id: string }) => b.id)).not.toContain(ids[0]);
      expect(box.map((b: { observation: string }) => b.observation)).toEqual(['(móvil 2 de 3)', '(móvil 3 de 3)']);
    });

    it('cantidad se acota al salir del campo', async () => {
      route();
      render(<OrderForm {...props} />);
      const q = screen.getByLabelText('Cantidad de móviles');
      await userEvent.clear(q);
      await userEvent.tab();
      expect(q).toHaveValue(1);
      await userEvent.clear(q);
      await userEvent.type(q, '9');
      await userEvent.tab();
      expect(q).toHaveValue(5);
    });
  });

  describe('destino e importe', () => {
    const D = { lat: -31.44, lon: -62.09 };
    const fares = () => apiMock.mock.calls.filter((c) => c[1] === '/fare');
    const orders = () => apiMock.mock.calls.filter((c) => c[1] === '/orders');
    const server = (quote: unknown) => apiMock.mockImplementation(async (_m: string, path: string) => (path === '/fare' ? quote : path.startsWith('/geocode') ? [{ label: 'Terminal', pickup: D }] : {}));

    it('buscar destino muestra el importe y lo manda en el pedido', async () => {
      server({ fare: 6270, distanceM: 350 });
      render(<OrderForm {...props} pick={P} />);
      await userEvent.type(screen.getByLabelText('Calle'), 'Mitre 100');
      await userEvent.type(screen.getByLabelText('Destino (si lo dice)'), 'termi');
      expect(fares()).toHaveLength(0);
      await userEvent.click(screen.getByRole('button', { name: 'Buscar destino' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Terminal' }));
      expect(await screen.findByText('$ 6.270')).toBeInTheDocument();
      expect(fares()[0]).toEqual(['POST', '/fare', { pickup: P, dropoff: D }]);
      await userEvent.click(screen.getByRole('button', { name: 'Cargar pedido' }));
      await waitFor(() => expect(orders()).toHaveLength(1));
      expect(orders()[0]![2]).toMatchObject({ destination: 'Terminal', dropoff: D });
      expect(screen.getByLabelText('Destino (si lo dice)')).toHaveValue('');
      expect(screen.queryByText(/Importe/)).toBeNull();
    });

    it('marcar en el mapa sirve sin texto y no se pierde al escribir el nombre', async () => {
      server({ fare: 2200, distanceM: 0 });
      let mark: ((p: typeof D) => boolean) | undefined;
      render(<OrderForm {...props} pick={P} onPickDropoff={(h) => { mark = h; }} />);
      await userEvent.click(screen.getByRole('button', { name: 'Marcar destino en el mapa' }));
      act(() => { expect(mark!(D)).toBe(false); });
      await userEvent.type(screen.getByLabelText('Destino (si lo dice)'), 'Casa');
      expect(await screen.findByText('$ 2.200')).toBeInTheDocument();
      expect(fares()).toHaveLength(1);
      await userEvent.click(screen.getByRole('button', { name: 'Quitar destino' }));
      expect(screen.queryByText(/Importe/)).toBeNull();
    });

    it('una respuesta vieja no pisa a la del destino nuevo', async () => {
      const resolvers: ((q: unknown) => void)[] = [];
      apiMock.mockImplementation((_m: string, path: string) => (path === '/fare' ? new Promise((r) => resolvers.push(r)) : Promise.resolve([])));
      let mark: ((p: typeof D) => boolean) | undefined;
      render(<OrderForm {...props} pick={P} onPickDropoff={(h) => { mark = h; }} />);
      await userEvent.click(screen.getByRole('button', { name: 'Marcar destino en el mapa' }));
      act(() => { mark!(D); });
      act(() => { mark!({ ...D, lat: -31.45 }); });
      expect(screen.getByText('Calculando importe…')).toBeInTheDocument();
      await act(async () => { resolvers[1]!({ fare: 9000, distanceM: 600 }); resolvers[0]!({ fare: 1, distanceM: 1 }); });
      expect(screen.getByText('$ 9.000')).toBeInTheDocument();
    });

    it('si no se puede calcular avisa y el pedido se carga igual', async () => {
      apiMock.mockImplementation(async (_m: string, path: string) => { if (path === '/fare') throw new ApiError(500, 'x'); return {}; });
      let mark: ((p: typeof D) => boolean) | undefined;
      render(<OrderForm {...props} pick={P} onPickDropoff={(h) => { mark = h; }} />);
      await userEvent.type(screen.getByLabelText('Calle'), 'Mitre 100');
      await userEvent.click(screen.getByRole('button', { name: 'Marcar destino en el mapa' }));
      act(() => { mark!(D); });
      expect(await screen.findByText('Importe sin calcular')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Cargar pedido' }));
      await waitFor(() => expect(orders()).toHaveLength(1));
    });
  });
});
