import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EMPTY, type Live } from './live';
import { Messages } from './Messages';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), api: apiMock }));

const movil = (driverId: string, label: string, connected = true) => ({ driverId, label, connected });
const liveOf = (extra: Partial<Live> = {}): Live => ({ ...EMPTY, moviles: { d1: movil('d1', '12') } as never, ...extra });
const msg = (id: string, o = {}) => ({ id, from: 'op', to: 'd1', text: `texto ${id}`, audioUrl: null, at: `2026-12-21T12:0${id}:00.000Z`, ...o });

beforeEach(() => {
  apiMock.mockReset();
  apiMock.mockResolvedValue([]);
});
afterEach(() => vi.unstubAllGlobals());

describe('Messages', () => {
  it('envía texto a un móvil', async () => {
    render(<Messages live={liveOf()} />);
    await userEvent.selectOptions(screen.getByLabelText('Destinatario'), 'd1');
    await userEvent.type(screen.getByLabelText('Mensaje'), 'Vení a la central');
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(apiMock).toHaveBeenCalledWith('POST', '/messages', { to: 'd1', text: 'Vení a la central' }));
    expect(screen.getByLabelText('Mensaje')).toHaveValue('');
  });

  it('audio que falla muestra Reintentar y reintenta', async () => {
    sessionStorage.setItem('central.token', 't');
    sessionStorage.setItem('central.role', 'operator');
    apiMock.mockResolvedValue([msg('1', { from: 'd1', to: 'operators', text: null, audioUrl: '/audio/a1' })]);
    const fetchMock = vi.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue({ ok: true, blob: async () => new Blob(['a']) });
    vi.stubGlobal('fetch', fetchMock);
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    render(<Messages live={liveOf()} />);
    await userEvent.click(await screen.findByRole('button', { name: '▶ Escuchar' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));
    expect(fetchMock).toHaveBeenLastCalledWith('/api/audio/a1', expect.objectContaining({ headers: { Authorization: 'Bearer t' } }));
    await waitFor(() => expect(document.querySelector('audio')).toHaveAttribute('src', 'blob:x'));
  });

  it('historial no duplica un mensaje que llegó por HTTP y por WebSocket', async () => {
    apiMock.mockResolvedValue([msg('1', { from: 'd1' })]);
    const { rerender } = render(<Messages live={liveOf()} />);
    expect(await screen.findByText('texto 1')).toBeInTheDocument();
    rerender(<Messages live={liveOf({ messages: [msg('1', { from: 'd1' }), msg('2')] })} />);
    expect(screen.getAllByText('texto 1')).toHaveLength(1);
    expect(screen.getByText('texto 2')).toBeInTheDocument();
    expect(screen.getByText('12', { selector: 'strong' })).toBeInTheDocument();
    expect(screen.getByText('Central', { selector: 'strong' })).toBeInTheDocument();
  });

  it('sin MediaRecorder el botón Grabar queda deshabilitado', () => {
    render(<Messages live={liveOf()} />);
    expect(screen.getByRole('button', { name: 'Grabar' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Grabar' })).toHaveAttribute('title', 'Micrófono no disponible');
  });

  it('un 401 al bajar el audio cierra la sesión', async () => {
    apiMock.mockResolvedValue([msg('1', { from: 'd1', text: null, audioUrl: '/audio/a1' })]);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({}) }));
    const out = vi.fn();
    window.addEventListener('central:logout', out);
    render(<Messages live={liveOf()} />);
    await userEvent.click(await screen.findByRole('button', { name: '▶ Escuchar' }));
    await waitFor(() => expect(out).toHaveBeenCalled());
    window.removeEventListener('central:logout', out);
  });

  it('si el móvil elegido se desconecta, no se manda a Todos: queda elegido y no se puede enviar', async () => {
    const { rerender } = render(<Messages live={liveOf()} />);
    await userEvent.selectOptions(screen.getByLabelText('Destinatario'), 'd1');
    rerender(<Messages live={liveOf({ moviles: { d1: movil('d1', '12', false) } as never })} />);
    expect(screen.getByLabelText('Destinatario')).toHaveValue('d1');
    expect(screen.getByText('El móvil se desconectó')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeDisabled();
    await userEvent.selectOptions(screen.getByLabelText('Destinatario'), 'all');
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeEnabled();
  });

  it('al volver online recupera los mensajes perdidos', async () => {
    const { rerender } = render(<Messages live={liveOf()} online={false} />);
    expect(apiMock).not.toHaveBeenCalled();
    rerender(<Messages live={liveOf()} online />);
    await waitFor(() => expect(apiMock).toHaveBeenCalledTimes(1));
    rerender(<Messages live={liveOf()} online={false} />);
    rerender(<Messages live={liveOf()} online />);
    await waitFor(() => expect(apiMock).toHaveBeenCalledTimes(2));
  });

  it('un mensaje de un móvil desconocido se rotula Móvil, no Central', async () => {
    apiMock.mockResolvedValue([msg('1', { from: 'zz', to: 'operators' })]);
    render(<Messages live={liveOf()} />);
    expect(await screen.findByText('Móvil', { selector: 'strong' })).toBeInTheDocument();
  });
});
