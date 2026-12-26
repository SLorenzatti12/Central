import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Banner } from './Banner';

const text = () => screen.queryByRole('status')?.textContent;
const since = new Date(2026, 11, 25, 22, 14).getTime();

describe('Banner', () => {
  it('en línea y sin nada guardado no aparece', () => {
    render(<Banner status="online" since={null} saved={0} />);
    expect(text()).toBeUndefined();
  });
  it('sin conexión: desde cuándo y qué quedó guardado', () => {
    const { rerender } = render(<Banner status="offline" since={since} saved={0} />);
    expect(text()).toBe('Sin conexión desde las 22:14 — reconectando…');
    rerender(<Banner status="offline" since={since} saved={1} />);
    expect(text()).toContain('1 pedido guardado en esta computadora: se manda solo al volver');
    rerender(<Banner status="offline" since={since} saved={3} />);
    expect(text()).toContain('3 pedidos guardados en esta computadora: se mandan solos al volver');
  });
  it('en línea con pedidos sin mandar, lo avisa igual', () => {
    render(<Banner status="online" since={null} saved={1} />);
    expect(text()).toBe('1 pedido guardado en esta computadora: se manda solo al volver');
  });
  it('al abrir dice que está conectando', () => {
    render(<Banner status="connecting" since={null} saved={0} />);
    expect(text()).toBe('Conectando…');
  });
});
