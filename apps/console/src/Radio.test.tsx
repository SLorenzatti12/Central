import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EMPTY, type Live } from './live';
import { Radio } from './Radio';

const apiMock = vi.hoisted(() => vi.fn());
const blobMock = vi.hoisted(() => vi.fn());
vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), api: apiMock, audioBlobUrl: blobMock }));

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
    expect(screen.getByRole('alert')).toHaveTextContent('No se pudo reproducir el audio');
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
});
