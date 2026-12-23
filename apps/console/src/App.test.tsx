import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from './App';

vi.mock('./MapView', () => ({ MapView: ({ onPick, pick }: { onPick?: (p: { lat: number; lon: number }) => void; pick?: unknown }) => <><span>mapa-acá</span>{onPick && <button onClick={() => onPick({ lat: 1, lon: 2 })}>mapa-pick</button>}{pick ? <span>punto-en-mapa</span> : null}</> }));
vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), api: vi.fn((_m: string, path: string) => Promise.resolve(path === '/shift/last' ? { closure: null } : path === '/admin/config' ? { offerTimeoutSec: 30, scheduledLeadMin: 30, signalLostAfterSec: 90, autoSanctionThreshold: 3, autoSanctionWindowMin: 60, autoSanctionDurationMin: 30, fareBase: 2200, fareBlock: 1100, farePartialPct: 70, centralZone: [] } : [])) }));
const liveBox = vi.hoisted(() => ({ orders: {} as Record<string, unknown>, alerts: {} as Record<string, unknown> }));
vi.mock('./useLive', () => ({ useLive: () => ({ live: { moviles: {}, orders: liveBox.orders, finished: {}, sanctions: {}, alerts: liveBox.alerts, queueConfirm: null, messages: [] }, status: 'online', dispatchLocal: () => {} }) }));

const reply = (status: number, body: unknown) =>
  vi.fn().mockResolvedValue({ ok: status < 400, status, json: async () => body });

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  vi.unstubAllGlobals();
});

async function submit() {
  await userEvent.type(screen.getByLabelText('Usuario'), 'op');
  await userEvent.type(screen.getByLabelText('Contraseña'), 'pw');
  await userEvent.click(screen.getByRole('button', { name: 'Ingresar' }));
}

describe('App', () => {
  it('modo oscuro: se prende, queda recordado y sigue lo que se elija en otra ventana', async () => {
    vi.stubGlobal('fetch', reply(200, { token: 't', role: 'operator' }));
    const theme = () => document.documentElement.dataset.theme;
    const { unmount } = render(<App />);
    expect(theme()).toBe('light');
    await submit();
    await userEvent.click(await screen.findByRole('button', { name: 'Modo oscuro', pressed: false }));
    expect(theme()).toBe('dark');
    unmount();
    render(<App />);
    expect(theme()).toBe('dark');
    expect(screen.getByRole('button', { name: 'Modo oscuro', pressed: true })).toBeInTheDocument();
    localStorage.setItem('central.theme', 'light');
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'central.theme' })); });
    expect(theme()).toBe('light');
  });

  it('sin sesión muestra el login; credenciales malas muestran "Usuario o contraseña incorrectos"', async () => {
    vi.stubGlobal('fetch', reply(401, { error: 'invalid_credentials' }));
    render(<App />);
    await submit();
    expect(await screen.findByText('Usuario o contraseña incorrectos')).toBeInTheDocument();
  });

  it('login correcto muestra la consola', async () => {
    vi.stubGlobal('fetch', reply(200, { token: 't', role: 'operator' }));
    render(<App />);
    await submit();
    expect(await screen.findByRole('heading', { name: 'Central' })).toBeInTheDocument();
  });

  it('el operador no ve la pestaña Administración; el admin sí', async () => {
    vi.stubGlobal('fetch', reply(200, { token: 't', role: 'operator' }));
    const { unmount } = render(<App />);
    await submit();
    await screen.findByRole('heading', { name: 'Central' });
    expect(screen.queryByRole('button', { name: 'Administración' })).toBeNull();
    unmount();
    sessionStorage.clear();
    vi.stubGlobal('fetch', reply(200, { token: 't', role: 'admin' }));
    render(<App />);
    await submit();
    expect(await screen.findByRole('button', { name: 'Administración' })).toBeInTheDocument();
  });

  it('volver a Operación suelta el mapa que había tomado Administración', async () => {
    vi.stubGlobal('fetch', reply(200, { token: 't', role: 'admin' }));
    render(<App />);
    await submit();
    await userEvent.click(await screen.findByRole('button', { name: 'Administración' }));
    await userEvent.click(screen.getByRole('button', { name: 'Lugares' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Marcar punto' }));
    expect(screen.getByText('mapa-pick')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Operación' }));
    expect(screen.queryByText('mapa-pick')).toBeNull();
  });

  it('Administración no desmonta Operación: conserva lo tipeado y la alarma', async () => {
    liveBox.orders = { o1: { id: 'o1', status: 'manual', address: 'X', createdAt: '2026-12-21T12:00:00.000Z' } };
    vi.stubGlobal('fetch', reply(200, { token: 't', role: 'admin' }));
    render(<App />);
    await submit();
    await userEvent.type(await screen.findByLabelText('Calle'), 'Mitre 100');
    await userEvent.click(screen.getByRole('button', { name: 'Administración' }));
    expect(screen.getByRole('heading', { name: 'Despacho manual', hidden: true })).toHaveClass('alarma');
    await userEvent.click(screen.getByRole('button', { name: 'Operación' }));
    expect(screen.getByLabelText('Calle')).toHaveValue('Mitre 100');
    liveBox.orders = {};
  });

  it('Sanciones tiene su pestaña, también para el operador, y avisa si queda despacho manual', async () => {
    liveBox.orders = { o1: { id: 'o1', status: 'manual', address: 'X', createdAt: '2026-12-21T12:00:00.000Z' } };
    vi.stubGlobal('fetch', reply(200, { token: 't', role: 'operator' }));
    render(<App />);
    await submit();
    expect(screen.queryByRole('button', { name: 'Sancionar' })).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'Sanciones' }));
    expect(screen.getByRole('button', { name: 'Sancionar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Operación' })).toHaveTextContent('Operación1');
    liveBox.orders = {};
  });

  it('el punto elegido queda dibujado aunque ya no se esté marcando', async () => {
    vi.stubGlobal('fetch', reply(200, { token: 't', role: 'operator' }));
    render(<App />);
    await submit();
    await userEvent.click(await screen.findByRole('button', { name: 'Marcar en el mapa' }));
    await userEvent.click(screen.getByText('mapa-pick'));
    expect(screen.queryByText('mapa-pick')).toBeNull();
    expect(screen.getByText('punto-en-mapa')).toBeInTheDocument();
  });

  it('marcar destino y después origen: el clic va al origen', async () => {
    vi.stubGlobal('fetch', reply(200, { token: 't', role: 'operator' }));
    render(<App />);
    await submit();
    await userEvent.click(await screen.findByRole('button', { name: 'Marcar destino en el mapa' }));
    await userEvent.click(screen.getByRole('button', { name: 'Marcar en el mapa' }));
    await userEvent.click(screen.getByText('mapa-pick'));
    expect(screen.getByText('punto-en-mapa')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Quitar destino' })).toBeNull();
  });
});

describe('mapa en otra ventana', () => {
  it('el botón abre /?mapa en la ventana central-mapa', async () => {
    const open = vi.fn();
    vi.stubGlobal('open', open);
    vi.stubGlobal('fetch', reply(200, { token: 't', role: 'operator' }));
    render(<App />);
    await submit();
    await userEvent.click(await screen.findByRole('button', { name: 'Abrir mapa en otra ventana' }));
    expect(open).toHaveBeenCalledWith('/?mapa', 'central-mapa');
  });

  it('con el mapa afuera se oculta el de la consola; vuelve para marcar y al cerrar la ventana', async () => {
    const win = { closed: false, focus: vi.fn(), postMessage: vi.fn() };
    vi.stubGlobal('open', () => win);
    vi.stubGlobal('fetch', reply(200, { token: 't', role: 'operator' }));
    render(<App />);
    await submit();
    await userEvent.click(await screen.findByRole('button', { name: 'Abrir mapa en otra ventana' }));
    expect(screen.queryByText('mapa-acá')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Marcar en el mapa' }));
    await userEvent.click(screen.getByText('mapa-pick'));
    expect(screen.queryByText('mapa-acá')).toBeNull();
    expect(screen.getByText('Punto marcado')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Marcar destino en el mapa' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar marcado' }));
    expect(screen.queryByText('mapa-acá')).toBeNull();

    win.closed = true;
    expect(await screen.findByText('mapa-acá', undefined, { timeout: 2500 })).toBeInTheDocument();
  });

  it('con el mapa afuera, "Ver en el mapa" de una alerta centra la otra ventana', async () => {
    const win = { closed: false, focus: vi.fn(), postMessage: vi.fn() };
    vi.stubGlobal('open', () => win);
    vi.stubGlobal('fetch', reply(200, { token: 't', role: 'operator' }));
    liveBox.alerts = { a1: { id: 'a1', driverId: 'd1', label: 'Auto 1', at: '2026-12-21T12:00:00.000Z', pos: { lat: 1, lon: 2 }, ackedAt: null } };
    try {
      render(<App />);
      await submit();
      await userEvent.click(await screen.findByRole('button', { name: 'Abrir mapa en otra ventana' }));
      await userEvent.click(screen.getByRole('button', { name: 'Ver en el mapa' }));
      expect(win.postMessage).toHaveBeenCalledWith({ focus: { lat: 1, lon: 2 } }, window.location.origin);
      expect(win.focus).toHaveBeenCalled();
    } finally {
      liveBox.alerts = {};
    }
  });

  it('con ?mapa y sesión muestra sólo el mapa', () => {
    sessionStorage.setItem('central.token', 't');
    sessionStorage.setItem('central.role', 'operator');
    window.history.pushState({}, '', '/?mapa');
    try {
      render(<App />);
      expect(screen.getByTestId('map-only')).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Central' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Abrir mapa en otra ventana' })).toBeNull();
    } finally {
      window.history.pushState({}, '', '/');
    }
  });

  it('con ?mapa y sin sesión muestra el login', () => {
    window.history.pushState({}, '', '/?mapa');
    try {
      render(<App />);
      expect(screen.getByRole('button', { name: 'Ingresar' })).toBeInTheDocument();
    } finally {
      window.history.pushState({}, '', '/');
    }
  });
});
