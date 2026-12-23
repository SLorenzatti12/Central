import type { Alert, MessageView, MovilView, Order, QueueEntry, Sanction, ToOperator } from '@central/core';
import type { Wire } from './api';

export interface Live {
  moviles: Record<string, Wire<MovilView>>;
  orders: Record<string, Wire<Order>>;
  finished: Record<string, Wire<Order>>; // últimas 12 h al conectar, más los que terminan después
  queue: Wire<QueueEntry>[];
  sanctions: Record<string, Wire<Sanction>>;
  alerts: Record<string, Wire<Alert>>;
  messages: MessageView[];
  queueConfirm: { orderId: string; driverId: string } | null;
  warnings: string[];
}

export const EMPTY: Live = { moviles: {}, orders: {}, finished: {}, queue: [], sanctions: {}, alerts: {}, messages: [], queueConfirm: null, warnings: [] };

const byKey = <T,>(xs: T[], key: (x: T) => string): Record<string, T> => Object.fromEntries(xs.map((x) => [key(x), x]));
const without = <T,>(r: Record<string, T>, k: string): Record<string, T> => {
  const { [k]: _, ...rest } = r;
  return rest;
};

const live = (o: Wire<Order>) => o.status !== 'finished' && o.status !== 'cancelled';

export function apply(s: Live, m: Wire<ToOperator>): Live {
  switch (m.t) {
    case 'snapshot':
      return { ...s, moviles: byKey(m.moviles, (x) => x.driverId), orders: byKey(m.orders.filter(live), (x) => x.id), finished: byKey(m.orders.filter((o) => o.status === 'finished'), (x) => x.id), queue: m.queue, sanctions: byKey(m.sanctions, (x) => x.id), alerts: byKey(m.alerts, (x) => x.id) };
    case 'order':
      return live(m.order)
        ? { ...s, orders: { ...s.orders, [m.order.id]: m.order } }
        : { ...s, orders: without(s.orders, m.order.id), finished: m.order.status === 'finished' ? { ...s.finished, [m.order.id]: m.order } : s.finished };
    case 'movil':
      return { ...s, moviles: { ...s.moviles, [m.movil.driverId]: m.movil } };
    case 'movil_gone':
      return { ...s, moviles: without(s.moviles, m.driverId) };
    case 'queue':
      return { ...s, queue: m.queue };
    case 'sanction':
      return { ...s, sanctions: m.sanction.liftedAt !== null ? without(s.sanctions, m.sanction.id) : { ...s.sanctions, [m.sanction.id]: m.sanction } };
    case 'alert':
      return { ...s, alerts: m.alert.closedAt !== null ? without(s.alerts, m.alert.id) : { ...s.alerts, [m.alert.id]: m.alert } };
    case 'message':
      return { ...s, messages: [...s.messages, m.msg].slice(-200) };
    case 'queue_confirm':
      return { ...s, queueConfirm: { orderId: m.orderId, driverId: m.driverId } };
    case 'warning':
      return { ...s, warnings: [...s.warnings, m.text].slice(-5) };
    default:
      return s;
  }
}

export const clearQueueConfirm = (s: Live): Live => ({ ...s, queueConfirm: null });
