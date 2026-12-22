import type { Order } from './types.js';

export interface ShiftSummary {
  finishedAuto: number; finishedManual: number; cancelled: number; stillManual: number;
  scheduledPending: { id: string; scheduledAt: Date; address: string; observation: string | null }[];
}

export function summarizeShift(orders: Order[], from: Date, to: Date): ShiftSummary {
  const inRange = (d: Date | null) => d !== null && d >= from && d < to;
  const finished = orders.filter((o) => o.status === 'finished' && inRange(o.finishedAt));
  return {
    finishedAuto: finished.filter((o) => !o.everManual).length,
    finishedManual: finished.filter((o) => o.everManual).length,
    cancelled: orders.filter((o) => o.status === 'cancelled' && inRange(o.cancelledAt)).length,
    stillManual: orders.filter((o) => o.status === 'manual').length,
    scheduledPending: orders.filter((o) => o.status === 'scheduled' && o.scheduledAt)
      .sort((a, b) => a.scheduledAt!.getTime() - b.scheduledAt!.getTime())
      .map((o) => ({ id: o.id, scheduledAt: o.scheduledAt!, address: o.address, observation: o.observation })),
  };
}
