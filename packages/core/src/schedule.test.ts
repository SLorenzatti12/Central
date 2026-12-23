import { describe, it, expect } from 'vitest';
import { isDue } from './schedule.js';
import { DEFAULT_CONFIG, type Order } from './types.js';

const now = new Date('2026-01-01T12:00:00Z');
const at = (m: number) => new Date(now.getTime() + m * 60_000);
const mk = (p: Partial<Order> = {}): Order => ({
  id: 'o1', status: 'scheduled', address: 'x', pickup: { lat: 0, lon: 0 }, observation: null, filters: [],
  payment: 'cash', prepaid: false, channel: 'phone', phone: null, scheduledAt: at(15), driverId: null,
  offerDeadline: null, everManual: false, distanceM: null, startedAt: null, createdByName: null, priority: false, destination: null, dropoff: null, fare: null, finalFare: null, meterFare: null, createdAt: now, finishedAt: null, cancelReason: null, cancelledAt: null, ...p,
});

describe('isDue', () => {
  it('scheduled due 15 min before', () => expect(isDue(mk(), now, DEFAULT_CONFIG)).toBe(true));
  it('scheduled not due 16 min before', () => expect(isDue(mk({ scheduledAt: at(16) }), now, DEFAULT_CONFIG)).toBe(false));
  it('not scheduled or no date is never due', () => {
    expect(isDue(mk({ status: 'pending' }), now, DEFAULT_CONFIG)).toBe(false);
    expect(isDue(mk({ scheduledAt: null }), now, DEFAULT_CONFIG)).toBe(false);
  });
});
