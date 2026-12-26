import { expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { MapOnly } from './MapOnly';

const box = vi.hoisted(() => ({ status: 'online' }));
vi.mock('./MapView', () => ({ MapView: ({ focus }: { focus?: { lat: number } | null }) => <span>centro {focus?.lat ?? 'ninguno'}</span> }));
vi.mock('./useLive', () => ({ useLive: () => ({ live: {}, status: box.status, since: null }) }));

it('sin conexión muestra el aviso y conectado no', () => {
  box.status = 'offline';
  const { unmount } = render(<MapOnly />);
  expect(screen.getByRole('status')).toHaveTextContent('Sin conexión — reconectando…');
  unmount();
  box.status = 'online';
  render(<MapOnly />);
  expect(screen.queryByRole('status')).toBeNull();
});

it('se centra cuando la consola lo pide; ignora mensajes de otro origen', () => {
  render(<MapOnly />);
  const send = (origin: string, lat: number) => act(() => { window.dispatchEvent(new MessageEvent('message', { origin, data: { focus: { lat, lon: 2 } } })); });
  send('https://otro.example', 9);
  expect(screen.getByText('centro ninguno')).toBeInTheDocument();
  send(window.location.origin, 1);
  expect(screen.getByText('centro 1')).toBeInTheDocument();
});
