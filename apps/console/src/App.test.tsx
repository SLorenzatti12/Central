import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from './App';

vi.mock('./MapView', () => ({ MapView: () => null }));
vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), api: vi.fn((_m: string, path: string) => Promise.resolve(path === '/shift/last' ? { closure: null } : [])) }));
vi.mock('./useLive', () => ({ useLive: () => ({ live: { moviles: {}, orders: {}, sanctions: {}, queueConfirm: null, messages: [] }, status: 'online', dispatchLocal: () => {} }) }));

const reply = (status: number, body: unknown) =>
  vi.fn().mockResolvedValue({ ok: status < 400, status, json: async () => body });

beforeEach(() => {
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

async function submit() {
  await userEvent.type(screen.getByLabelText('Usuario'), 'op');
  await userEvent.type(screen.getByLabelText('Contraseña'), 'pw');
  await userEvent.click(screen.getByRole('button', { name: 'Ingresar' }));
}

describe('App', () => {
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
});
