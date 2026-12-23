import { describe, it, expect } from 'vitest';
import { summarizeShift } from './shift.js';
import type { Order } from './types.js';

const from = new Date('2026-01-01T00:00:00Z');
const to = new Date('2026-01-02T00:00:00Z');
const d = (h: number) => new Date(from.getTime() + h * 3_600_000);
const mk = (p: Partial<Order> = {}): Order => ({
  id: 'o', status: 'finished', address: 'x', pickup: { lat: 0, lon: 0 }, observation: null, filters: [],
  payment: 'cash', prepaid: false, channel: 'phone', phone: null, scheduledAt: null, driverId: null,
  offerDeadline: null, everManual: false, distanceM: null, startedAt: null, createdByName: null, priority: false, destination: null, dropoff: null, fare: null, finalFare: null, meterFare: null, createdAt: d(1), finishedAt: d(2), cancelReason: null, cancelledAt: null, ...p,
});

describe('summarizeShift', () => {
  it('summary splits auto and manual', () => {
    const s = summarizeShift([
      mk(), mk({ everManual: true }), mk({ everManual: true }),
      mk({ finishedAt: to }), mk({ finishedAt: from }),
      mk({ status: 'cancelled', finishedAt: null, cancelledAt: d(3) }), mk({ status: 'cancelled', finishedAt: null, createdAt: d(30), cancelledAt: d(30) }),
      // creado antes del turno, cancelado dentro: cuenta en este turno
      mk({ status: 'cancelled', finishedAt: null, createdAt: d(-5), cancelledAt: d(4) }),
      // creado dentro, cancelado después del cierre: no cuenta acá
      mk({ status: 'cancelled', finishedAt: null, createdAt: d(5), cancelledAt: d(30) }),
    ], from, to);
    expect(s.finishedAuto).toBe(2); // d(2) and finishedAt === from (inclusive)
    expect(s.finishedManual).toBe(2);
    expect(s.cancelled).toBe(2);
  });
  it('summary lists pending scheduled sorted', () => {
    const s = summarizeShift([
      mk({ id: 'b', status: 'scheduled', scheduledAt: d(20), finishedAt: null, observation: 'n' }),
      mk({ id: 'a', status: 'scheduled', scheduledAt: d(10), finishedAt: null }),
    ], from, to);
    expect(s.scheduledPending).toEqual([
      { id: 'a', scheduledAt: d(10), address: 'x', observation: null },
      { id: 'b', scheduledAt: d(20), address: 'x', observation: 'n' },
    ]);
  });

  it('stillManual cuenta pedidos en manual', () => {
    const s = summarizeShift([mk({ status: 'manual' }), mk({ status: 'manual' }), mk()], from, to);
    expect(s.stillManual).toBe(2);
  });
});
