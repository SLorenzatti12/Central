import type { Order, OrderEvent, OrderStatus } from './types.js';

export class InvalidTransition extends Error {
  constructor(status: OrderStatus, ev: OrderEvent['type'], why = '') {
    super(`Transición inválida: ${ev} desde ${status}${why ? ` (${why})` : ''}`);
    this.name = 'InvalidTransition';
  }
}

const CANCELLABLE: OrderStatus[] = ['scheduled', 'pending', 'offered', 'manual', 'assigned', 'en_route'];

export function applyEvent(order: Order, ev: OrderEvent, now: Date): Order {
  const bad = (why?: string): never => { throw new InvalidTransition(order.status, ev.type, why); };
  const s = order.status;
  switch (ev.type) {
    case 'dispatch':
      return s === 'scheduled' ? { ...order, status: 'pending' } : bad();
    case 'offer':
      return s === 'pending' || s === 'manual'
        ? { ...order, status: 'offered', driverId: ev.driverId, offerDeadline: ev.deadline, distanceM: ev.distanceM } : bad();
    case 'to_manual':
      return s === 'pending' ? { ...order, status: 'manual', everManual: true } : bad();
    case 'accept':
      if (s !== 'offered') return bad();
      if (order.driverId !== ev.driverId) return bad('otro chofer');
      if (!order.offerDeadline || now > order.offerDeadline) return bad('oferta vencida');
      return { ...order, status: 'assigned', offerDeadline: null };
    case 'reject':
      if (s !== 'offered') return bad();
      if (order.driverId !== ev.driverId) return bad('otro chofer');
      return { ...order, status: 'manual', driverId: null, offerDeadline: null, everManual: true };
    case 'start_route':
      return s === 'assigned' ? { ...order, status: 'en_route', startedAt: now } : bad();
    case 'pickup':
      return s === 'en_route' ? { ...order, status: 'on_board' } : bad();
    case 'finish':
      return s === 'on_board' ? { ...order, status: 'finished', finishedAt: now, finalFare: ev.finalFare } : bad();
    case 'cancel':
      if (!CANCELLABLE.includes(s)) return bad();
      if (!ev.reason.trim()) return bad('motivo obligatorio');
      return { ...order, status: 'cancelled', cancelReason: ev.reason.trim(), cancelledAt: now };
  }
}
