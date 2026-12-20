import type { DispatchConfig, Order } from './types.js';

export function isDue(order: Order, now: Date, cfg: DispatchConfig): boolean {
  return order.status === 'scheduled' && order.scheduledAt !== null
    && order.scheduledAt.getTime() - cfg.scheduledLeadMin * 60_000 <= now.getTime();
}
