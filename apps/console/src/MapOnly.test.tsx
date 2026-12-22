import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MapOnly } from './MapOnly';

const box = vi.hoisted(() => ({ status: 'online' }));
vi.mock('./MapView', () => ({ MapView: () => null }));
vi.mock('./useLive', () => ({ useLive: () => ({ live: {}, status: box.status }) }));

it('sin conexión muestra el aviso y conectado no', () => {
  box.status = 'offline';
  const { unmount } = render(<MapOnly />);
  expect(screen.getByRole('status')).toHaveTextContent('Sin conexión — reconectando…');
  unmount();
  box.status = 'online';
  render(<MapOnly />);
  expect(screen.queryByRole('status')).toBeNull();
});
