import { describe, expect, it } from 'vitest';
import { apply, EMPTY, type Live } from './live';

const order = (id: string, status: string) => ({ id, status }) as never;
const snap = (orders: unknown[]) => ({ t: 'snapshot', moviles: [], orders, queue: [], sanctions: [], alerts: [] }) as never;

describe('apply', () => {
  it('order repetido no duplica', () => {
    let s = apply(EMPTY, { t: 'order', order: order('A', 'pending') });
    s = apply(s, { t: 'order', order: order('A', 'offered') });
    expect(Object.keys(s.orders)).toEqual(['A']);
    expect(s.orders.A.status).toBe('offered');
  });

  it('order finished sale de la lista', () => {
    let s = apply(EMPTY, { t: 'order', order: order('A', 'on_board') });
    s = apply(s, { t: 'order', order: order('A', 'finished') });
    s = apply(s, { t: 'order', order: order('B', 'cancelled') });
    expect(s.orders).toEqual({});
    expect(Object.keys(s.finished)).toEqual(['A']);
  });

  it('snapshot tras corte reemplaza: el pedido finalizado durante el corte desaparece', () => {
    let s = apply(EMPTY, { t: 'order', order: order('A', 'assigned') });
    s = apply(s, { t: 'order', order: order('B', 'pending') });
    s = apply(s, snap([order('B', 'pending')]));
    expect(Object.keys(s.orders)).toEqual(['B']);
  });

  it('snapshot ignora pedidos finalizados o cancelados', () => {
    const s = apply(EMPTY, snap([order('A', 'finished'), order('B', 'cancelled'), order('C', 'manual')]));
    expect(Object.keys(s.orders)).toEqual(['C']);
    expect(Object.keys(s.finished)).toEqual(['A']);
  });

  it('sanción levantada se borra', () => {
    const sanction = { id: 'S', liftedAt: null } as never;
    let s = apply(EMPTY, { t: 'sanction', sanction });
    expect(Object.keys(s.sanctions)).toEqual(['S']);
    s = apply(s, { t: 'sanction', sanction: { id: 'S', liftedAt: '2026-01-01T00:00:00Z' } as never });
    expect(s.sanctions).toEqual({});
  });

  it('mensajes se limitan a 200', () => {
    let s: Live = EMPTY;
    for (let i = 0; i < 205; i++) s = apply(s, { t: 'message', msg: { id: String(i) } as never });
    expect(s.messages).toHaveLength(200);
    expect(s.messages[0].id).toBe('5');
  });

  it('un mensaje desconocido deja el estado igual', () => {
    expect(apply(EMPTY, { t: 'futuro' } as never)).toBe(EMPTY);
  });
});
