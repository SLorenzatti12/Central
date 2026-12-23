import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EMPTY, type Live } from './live';
import { Radio } from './Radio';

const apiMock = vi.hoisted(() => vi.fn());
const blobMock = vi.hoisted(() => vi.fn());
const startMock = vi.hoisted(() => vi.fn());
const canRecordMock = vi.hoisted(() => vi.fn());
vi.mock('./record', () => ({ startRecording: startMock, canRecord: canRecordMock }));
vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), api: apiMock, audioBlobUrl: blobMock }));

const blob = new Blob(['x']);
let cancel: ReturnType<typeof vi.fn>;
let stop: ReturnType<typeof vi.fn>;
const talk = () => screen.getByRole('button', { name: /Mantener para hablar|Hablar a |Soltá para enviar/ });
const sent = () => apiMock.mock.calls.filter(([, path]) => String(path).startsWith('/messages/audio'));
const sentTo = (id: string) => ['POST', `/messages/audio?to=${id}`, undefined, { rawBody: blob, contentType: 'audio/webm' }];
async function holdAndRelease() {
  fireEvent.pointerDown(talk());
  await screen.findByRole('button', { name: /^Soltá para enviar a / });
  fireEvent.pointerUp(talk());
  await waitFor(() => expect(sent().length).toBeGreaterThan(0));
}

class FakeAudio {
  static last: FakeAudio;
  src = '';
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  played: string[] = [];
  play = vi.fn(async () => { this.played.push(this.src); });
  pause = vi.fn();
  constructor() { FakeAudio.last = this; }
}

const movil = (driverId: string, label: string) => ({ driverId, label, connected: true });
const liveOf = (messages: Live['messages'] = []): Live => ({ ...EMPTY, moviles: { d1: movil('d1', '12'), d2: movil('d2', '7') } as never, messages });
const call = (id: string, from: string, time = '12:01:00', o = {}) => ({ id, from, to: 'operators', text: null, audioUrl: `/audio/${id}`, at: `2026-12-21T${time}.000Z`, ...o });
const now = new Date('2026-12-21T12:03:30.000Z');
const rows = () => within(screen.getByRole('list')).getAllByRole('button');

beforeEach(() => {
  apiMock.mockReset();
  apiMock.mockResolvedValue([]);
  blobMock.mockReset();
  blobMock.mockImplementation(async (url: string) => `blob:${url.slice(7)}`);
  vi.stubGlobal('Audio', FakeAudio);
  URL.revokeObjectURL = vi.fn();
  canRecordMock.mockReturnValue(true);
  startMock.mockReset();
  cancel = vi.fn();
  stop = vi.fn(async () => ({ blob, type: 'audio/webm' }));
  startMock.mockResolvedValue({ stop, cancel });
});
afterEach(() => vi.unstubAllGlobals());

describe('Radio', () => {
  it('muestra en grande el último móvil que llamó y la lista, más nueva primero', async () => {
    apiMock.mockResolvedValue([call('a', 'd1', '12:01:00'), call('b', 'd2', '12:03:00')]);
    render(<Radio live={liveOf()} now={now} />);
    await screen.findByRole('list');
    expect(document.querySelector('.radio-last')).toHaveTextContent('Móvil 7');
    expect(document.querySelector('.radio-last')).toHaveTextContent('hace 30 s');
    expect(rows()).toHaveLength(2);
    expect(rows()[0]).toHaveTextContent('Móvil 7');
  });

  it('pasado el minuto dice hace N min', async () => {
    apiMock.mockResolvedValue([call('a', 'd1', '12:01:00')]);
    render(<Radio live={liveOf()} now={now} />);
    expect(await screen.findByText('hace 2 min')).toBeInTheDocument();
  });

  it('ignora textos y audios enviados por la central', async () => {
    apiMock.mockResolvedValue([call('a', 'op', '12:01:00', { to: 'd1' }), call('b', 'd1', '12:02:00', { audioUrl: null, text: 'hola' })]);
    render(<Radio live={liveOf()} now={now} />);
    expect(await screen.findByText('Sin llamadas')).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('muestra como máximo 10 llamadas', async () => {
    apiMock.mockResolvedValue(Array.from({ length: 12 }, (_, i) => call(`c${i}`, 'd1', `12:00:${10 + i}`)));
    render(<Radio live={liveOf()} now={now} />);
    await screen.findByRole('list');
    expect(rows()).toHaveLength(10);
  });

  it('una llamada nueva en vivo suena sola y elige ese móvil', async () => {
    apiMock.mockResolvedValue([call('a', 'd1')]);
    const { rerender } = render(<Radio live={liveOf()} now={now} />);
    await screen.findByRole('list');
    rerender(<Radio live={liveOf([call('b', 'd2', '12:02:00')])} now={now} />);
    await waitFor(() => expect(FakeAudio.last.played).toEqual(['blob:b']));
    expect(rows()[0]).toHaveAttribute('aria-pressed', 'true');
    expect(rows()[1]).toHaveAttribute('aria-pressed', 'false');
  });

  it('el historial y lo que ya estaba en vivo al montar no suenan', async () => {
    apiMock.mockResolvedValue([call('a', 'd1')]);
    const live = liveOf([call('b', 'd2', '12:02:00')]);
    const { rerender } = render(<Radio live={live} now={now} />);
    await screen.findByRole('list');
    apiMock.mockResolvedValue([call('a', 'd1'), call('c', 'd1', '12:03:00')]);
    rerender(<Radio live={live} now={now} online={false} />);
    rerender(<Radio live={live} now={now} online />);
    await waitFor(() => expect(rows()).toHaveLength(3));
    rerender(<Radio live={liveOf([...live.messages, call('c', 'd1', '12:03:00')])} now={now} />);
    expect(blobMock).not.toHaveBeenCalled();
    expect(FakeAudio.last.play).not.toHaveBeenCalled();
  });

  it('dos llamadas seguidas suenan en orden', async () => {
    const { rerender } = render(<Radio live={liveOf()} now={now} />);
    rerender(<Radio live={liveOf([call('a', 'd1'), call('b', 'd2', '12:02:00')])} now={now} />);
    await waitFor(() => expect(FakeAudio.last.played).toEqual(['blob:a']));
    act(() => FakeAudio.last.onended!());
    await waitFor(() => expect(FakeAudio.last.played).toEqual(['blob:a', 'blob:b']));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:a');
  });

  it('una descarga que falla no traba la cola', async () => {
    blobMock.mockRejectedValueOnce(new Error('x'));
    const { rerender } = render(<Radio live={liveOf()} now={now} />);
    rerender(<Radio live={liveOf([call('a', 'd1'), call('b', 'd2', '12:02:00')])} now={now} />);
    await waitFor(() => expect(FakeAudio.last.played).toEqual(['blob:b']));
  });

  it('el error de reproducción se va cuando suena un audio posterior', async () => {
    blobMock.mockRejectedValueOnce(new Error('x'));
    const { rerender } = render(<Radio live={liveOf()} now={now} />);
    rerender(<Radio live={liveOf([call('a', 'd1')])} now={now} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo reproducir el audio');
    rerender(<Radio live={liveOf([call('a', 'd1'), call('b', 'd2', '12:02:00')])} now={now} />);
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  it('tocar otra llamada mientras descarga no descarta la que nunca sonó', async () => {
    apiMock.mockResolvedValue([call('h', 'd1', '12:00:00')]);
    blobMock.mockReturnValueOnce(new Promise(() => {}));
    const { rerender } = render(<Radio live={liveOf()} now={now} />);
    await screen.findByRole('list');
    rerender(<Radio live={liveOf([call('a', 'd2', '12:02:00')])} now={now} />);
    await userEvent.click(rows()[1]!);
    await waitFor(() => expect(FakeAudio.last.played).toEqual(['blob:h']));
    act(() => FakeAudio.last.onended!());
    await waitFor(() => expect(FakeAudio.last.played).toEqual(['blob:h', 'blob:a']));
  });

  it('si el navegador bloquea el sonido aparece Activar sonido', async () => {
    const { rerender } = render(<Radio live={liveOf()} now={now} />);
    FakeAudio.last.play.mockRejectedValueOnce(new DOMException('x', 'NotAllowedError'));
    rerender(<Radio live={liveOf([call('a', 'd1')])} now={now} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Activar sonido' }));
    expect(FakeAudio.last.play).toHaveBeenCalledTimes(2);
    expect(FakeAudio.last.src).toBe('blob:a');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Activar sonido' })).not.toBeInTheDocument());
  });

  it('tocar una llamada de la lista la reproduce', async () => {
    apiMock.mockResolvedValue([call('a', 'd1'), call('b', 'd2', '12:02:00')]);
    render(<Radio live={liveOf()} now={now} />);
    await screen.findByRole('list');
    await userEvent.click(rows()[1]!);
    await waitFor(() => expect(FakeAudio.last.played).toEqual(['blob:a']));
    expect(rows()[1]).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(rows()[0]!); // interrumpe la que suena
    await waitFor(() => expect(FakeAudio.last.played).toEqual(['blob:a', 'blob:b']));
  });

  it('móvil fuera de la flota se muestra como Móvil', async () => {
    apiMock.mockResolvedValue([call('a', 'zz')]);
    render(<Radio live={liveOf()} now={now} />);
    await screen.findByRole('list');
    expect(document.querySelector('.radio-last strong')!.textContent).toBe('Móvil');
  });

  it('mantener y soltar manda el audio al último que llamó', async () => {
    apiMock.mockResolvedValue([call('a', 'd1', '12:01:00'), call('b', 'd2', '12:02:00')]);
    render(<Radio live={liveOf()} now={now} />);
    await screen.findByRole('list');
    await holdAndRelease();
    expect(sent()).toEqual([sentTo('d2')]);
  });

  it('mientras graba dice a quién se envía y sacar el puntero envía', async () => {
    apiMock.mockResolvedValue([call('a', 'd1')]);
    render(<Radio live={liveOf()} now={now} />);
    await screen.findByRole('list');
    fireEvent.pointerDown(talk());
    expect(await screen.findByRole('button', { name: 'Soltá para enviar a Móvil 12' })).toBeEnabled();
    fireEvent.pointerLeave(talk());
    await waitFor(() => expect(sent()).toEqual([sentTo('d1')]));
    expect(await screen.findByRole('button', { name: 'Hablar a Móvil 12' })).toBeEnabled();
  });

  it('con el teclado también se puede mantener y soltar', async () => {
    apiMock.mockResolvedValue([call('a', 'd1')]);
    render(<Radio live={liveOf()} now={now} />);
    await screen.findByRole('list');
    fireEvent.keyDown(talk(), { key: ' ' });
    await screen.findByRole('button', { name: /^Soltá para enviar a / });
    fireEvent.keyUp(talk(), { key: ' ' });
    await waitFor(() => expect(sent()).toEqual([sentTo('d1')]));
  });

  it('soltar antes de que arranque el micrófono no envía', async () => {
    apiMock.mockResolvedValue([call('a', 'd1')]);
    let resolve!: (r: unknown) => void;
    startMock.mockReturnValue(new Promise((r) => { resolve = r; }));
    render(<Radio live={liveOf()} now={now} />);
    await screen.findByRole('list');
    fireEvent.pointerDown(talk());
    fireEvent.pointerUp(talk());
    await act(async () => resolve({ stop, cancel }));
    expect(cancel).toHaveBeenCalled();
    expect(sent()).toEqual([]);
  });

  it('si el elegido se desconecta mientras graba, igual se puede soltar', async () => {
    apiMock.mockResolvedValue([call('a', 'd1')]);
    const { rerender } = render(<Radio live={liveOf()} now={now} />);
    await screen.findByRole('list');
    fireEvent.pointerDown(talk());
    await screen.findByRole('button', { name: /^Soltá para enviar a / });
    rerender(<Radio live={{ ...liveOf(), moviles: {} }} now={now} />);
    expect(talk()).toBeEnabled();
    fireEvent.pointerUp(talk());
    await waitFor(() => expect(sent()).toEqual([sentTo('d1')]));
  });

  it('con el móvil desconectado Hablar queda deshabilitado', async () => {
    apiMock.mockResolvedValue([call('a', 'd1')]);
    render(<Radio live={{ ...liveOf(), moviles: { d1: { ...movil('d1', '12'), connected: false } } as never }} now={now} />);
    await screen.findByRole('list');
    expect(talk()).toBeDisabled();
  });

  it('sin llamadas Hablar queda deshabilitado', async () => {
    render(<Radio live={liveOf()} now={now} />);
    await screen.findByText('Sin llamadas');
    expect(talk()).toBeDisabled();
  });

  it('sin micrófono Hablar queda deshabilitado y lo dice', async () => {
    apiMock.mockResolvedValue([call('a', 'd1')]);
    startMock.mockRejectedValue(new Error('denied'));
    render(<Radio live={liveOf()} now={now} />);
    await screen.findByRole('list');
    fireEvent.pointerDown(talk());
    await waitFor(() => expect(talk()).toBeDisabled());
    expect(talk()).toHaveAttribute('title', 'Micrófono no disponible');
  });

  it('mientras envía queda deshabilitado y si falla muestra No se pudo enviar el audio', async () => {
    let reject!: (e: Error) => void;
    apiMock.mockImplementation((method: string) => (method === 'GET' ? Promise.resolve([call('a', 'd1')]) : new Promise((_, r) => { reject = r; })));
    render(<Radio live={liveOf()} now={now} />);
    await screen.findByRole('list');
    await holdAndRelease();
    expect(talk()).toBeDisabled();
    await act(async () => reject(new Error('x')));
    expect(screen.getByRole('alert')).toHaveTextContent('No se pudo enviar el audio');
    expect(talk()).toBeEnabled();
  });

  it('una llamada más nueva que llega al recargar el historial pasa a ser el destinatario', async () => {
    apiMock.mockResolvedValue([call('a', 'd1', '12:01:00'), call('b', 'd2', '12:02:00')]);
    const { rerender } = render(<Radio live={liveOf()} now={now} />);
    await screen.findByRole('list');
    await userEvent.click(rows()[1]!); // elige d1
    apiMock.mockResolvedValue([call('a', 'd1', '12:01:00'), call('b', 'd2', '12:02:00'), call('c', 'd2', '12:03:00')]);
    rerender(<Radio live={liveOf()} now={now} online={false} />);
    rerender(<Radio live={liveOf()} now={now} online />);
    await waitFor(() => expect(rows()).toHaveLength(3));
    await holdAndRelease();
    expect(sent()).toEqual([sentTo('d2')]);
  });

  it('el botón nombra al destinatario y lo fija al apretar', async () => {
    apiMock.mockResolvedValue([call('a', 'd1')]);
    const { rerender } = render(<Radio live={liveOf()} now={now} />);
    await screen.findByRole('list');
    expect(talk()).toHaveTextContent('Hablar a Móvil 12');
    fireEvent.pointerDown(talk());
    await screen.findByRole('button', { name: 'Soltá para enviar a Móvil 12' });
    rerender(<Radio live={liveOf([call('b', 'd2', '12:02:00')])} now={now} />);
    expect(talk()).toHaveTextContent('Soltá para enviar a Móvil 12');
    fireEvent.pointerUp(talk());
    expect(await screen.findByRole('button', { name: 'Hablar a Móvil 7' })).toBeEnabled();
  });

  it.each([
    ['ya descargada', false],
    ['todavía descargando', true],
  ])('una llamada %s no suena mientras se graba ni se envía, y suena después', async (_, downloading) => {
    let download!: (url: string) => void;
    if (downloading) blobMock.mockReturnValueOnce(new Promise((r) => { download = r; }));
    let sendDone!: () => void;
    apiMock.mockImplementation((method: string) => (method === 'GET' ? Promise.resolve([call('h', 'd1', '12:00:00')]) : new Promise<void>((r) => { sendDone = r; })));
    const { rerender } = render(<Radio live={liveOf()} now={now} />);
    await screen.findByRole('list');
    const incoming = liveOf([call('a', 'd2', '12:02:00')]);
    if (downloading) rerender(<Radio live={incoming} now={now} />);
    fireEvent.pointerDown(talk());
    await screen.findByRole('button', { name: /^Soltá para enviar a / });
    rerender(<Radio live={incoming} now={now} />);
    if (downloading) await act(async () => download('blob:a'));
    await act(async () => {});
    expect(FakeAudio.last.play).not.toHaveBeenCalled();
    fireEvent.pointerUp(talk());
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(FakeAudio.last.play).not.toHaveBeenCalled();
    await act(async () => sendDone());
    await waitFor(() => expect(FakeAudio.last.played).toEqual(['blob:a']));
  });
});
