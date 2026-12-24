import { isSanctioned } from './sanctions.js';
import type { DispatchConfig, Filter, Movil, Order, Sanction } from './types.js';

export function hasSignal(m: Movil, now: Date, cfg: DispatchConfig): boolean {
  return m.connected && !m.away && m.lastFix !== null && now.getTime() - m.lastFix.at.getTime() <= cfg.signalLostAfterSec * 1000;
}

export function matchesFilters(m: Movil, filters: Filter[]): boolean {
  return filters.every((f) => m.driverAttrs.includes(f) || m.vehicleAttrs.includes(f));
}

/** Por qué un móvil no puede recibir el pedido (el primer motivo), o null si es candidato. */
export type Exclusion = 'busy' | 'disconnected' | 'no_signal' | 'offering' | 'sanctioned' | 'filters' | 'alert';

export function exclusion(
  order: Order, m: Movil, sanctions: Sanction[], now: Date, cfg: DispatchConfig,
  opts: { ignoreSignal?: boolean } = {},
): Exclusion | null {
  if (m.alert) return 'alert'; // una oferta haría sonar el teléfono
  if (m.state !== 'free') return 'busy';
  if (!m.connected) return 'disconnected';
  if (!opts.ignoreSignal && !hasSignal(m, now, cfg)) return 'no_signal';
  if (m.pendingOfferOrderId !== null) return 'offering';
  if (isSanctioned(m.driverId, sanctions, now)) return 'sanctioned';
  if (!matchesFilters(m, order.filters)) return 'filters';
  return null;
}

export function eligible(
  order: Order, moviles: Movil[], sanctions: Sanction[], now: Date, cfg: DispatchConfig,
  opts: { ignoreSignal?: boolean } = {},
): Movil[] {
  return moviles.filter((m) => exclusion(order, m, sanctions, now, cfg, opts) === null);
}
