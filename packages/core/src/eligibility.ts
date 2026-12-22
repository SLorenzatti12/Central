import { isSanctioned } from './sanctions.js';
import type { DispatchConfig, Filter, Movil, Order, Sanction } from './types.js';

export function hasSignal(m: Movil, now: Date, cfg: DispatchConfig): boolean {
  return m.connected && m.lastFix !== null && now.getTime() - m.lastFix.at.getTime() <= cfg.signalLostAfterSec * 1000;
}

export function matchesFilters(m: Movil, filters: Filter[]): boolean {
  return filters.every((f) => m.driverAttrs.includes(f) || m.vehicleAttrs.includes(f));
}

export function eligible(
  order: Order, moviles: Movil[], sanctions: Sanction[], now: Date, cfg: DispatchConfig,
  opts: { ignoreSignal?: boolean } = {},
): Movil[] {
  return moviles.filter((m) =>
    m.state === 'free' && m.connected && (opts.ignoreSignal || hasSignal(m, now, cfg)) &&
    m.pendingOfferOrderId === null && !isSanctioned(m.driverId, sanctions, now) && matchesFilters(m, order.filters));
}
