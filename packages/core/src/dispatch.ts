import { eligible, hasSignal } from './eligibility.js';
import type { QueueEntry } from './queue.js';
import type { DispatchConfig, Movil, Order, Sanction } from './types.js';

export type DispatchDecision =
  | { kind: 'offer'; driverId: string; via: 'queue' | 'eta' }
  | { kind: 'confirm_queue'; driverId: string }
  | { kind: 'manual'; reason: 'no_candidates' };

export function decideDispatch(i: {
  order: Order; moviles: Movil[]; queue: QueueEntry[]; sanctions: Sanction[];
  etaSec: Map<string, number>; now: Date; cfg: DispatchConfig; skipQueue?: Set<string>;
}): DispatchDecision {
  if (i.order.channel === 'in_person') {
    const ok = eligible(i.order, i.moviles, i.sanctions, i.now, i.cfg, { ignoreSignal: true });
    for (const e of i.queue) {
      if (i.skipQueue?.has(e.driverId)) continue;
      const m = ok.find((x) => x.driverId === e.driverId);
      if (!m) continue;
      return hasSignal(m, i.now, i.cfg)
        ? { kind: 'offer', driverId: m.driverId, via: 'queue' }
        : { kind: 'confirm_queue', driverId: m.driverId };
    }
  }
  const best = eligible(i.order, i.moviles, i.sanctions, i.now, i.cfg)
    .filter((m) => i.etaSec.has(m.driverId))
    .sort((a, b) => i.etaSec.get(a.driverId)! - i.etaSec.get(b.driverId)! || (a.driverId < b.driverId ? -1 : 1))[0];
  return best ? { kind: 'offer', driverId: best.driverId, via: 'eta' } : { kind: 'manual', reason: 'no_candidates' };
}
