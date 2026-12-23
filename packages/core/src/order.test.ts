import { describe, it, expect } from 'vitest';
import { applyEvent, InvalidTransition } from './order.js';
import type { Order } from './types.js';

const now = new Date('2026-01-01T12:00:00Z');
const mkOrder = (p: Partial<Order> = {}): Order => ({
  id: 'o1', status: 'pending', address: 'X 1', pickup: { lat: -31.4, lon: -62.08 },
  observation: null, filters: [], payment: 'cash', prepaid: false, channel: 'phone',
  phone: null, scheduledAt: null, driverId: null, offerDeadline: null, everManual: false, distanceM: null, startedAt: null, createdByName: null, priority: false, destination: null, dropoff: null, fare: null, finalFare: null, meterFare: null,
  createdAt: now, finishedAt: null, cancelReason: null, cancelledAt: null, ...p,
});
const deadline = new Date(now.getTime() + 60_000);

describe('applyEvent', () => {
  it('scheduled order dispatches to pending', () => {
    expect(applyEvent(mkOrder({ status: 'scheduled' }), { type: 'dispatch' }, now).status).toBe('pending');
  });
  it('offer sets driver and deadline', () => {
    const o = applyEvent(mkOrder(), { type: 'offer', driverId: 'd1', deadline, distanceM: null }, now);
    expect(o).toMatchObject({ status: 'offered', driverId: 'd1', offerDeadline: deadline });
  });
  it('offer copies distanceM and a re-offer after reject replaces it', () => {
    const o1 = applyEvent(mkOrder(), { type: 'offer', driverId: 'd1', deadline, distanceM: 1250 }, now);
    expect(o1.distanceM).toBe(1250);
    const r = applyEvent(o1, { type: 'reject', driverId: 'd1', reason: 'rejected' }, now);
    const o2 = applyEvent(r, { type: 'offer', driverId: 'd2', deadline, distanceM: 300 }, now);
    expect(o2.distanceM).toBe(300);
  });
  it('start_route sets startedAt; distanceM and startedAt survive pickup and finish', () => {
    const a = mkOrder({ status: 'assigned', distanceM: 900 });
    const t = new Date('2026-01-01T12:05:00Z');
    const en = applyEvent(a, { type: 'start_route' }, t);
    expect(en.startedAt).toEqual(t);
    const done = applyEvent(applyEvent(en, { type: 'pickup' }, now), { type: 'finish', finalFare: 6270 }, now);
    expect(done).toMatchObject({ distanceM: 900, startedAt: t });
  });
  it('accept by offered driver before deadline assigns', () => {
    const o = mkOrder({ status: 'offered', driverId: 'd1', offerDeadline: deadline });
    const r = applyEvent(o, { type: 'accept', driverId: 'd1' }, now);
    expect(r.status).toBe('assigned');
    expect(r.offerDeadline).toBeNull();
  });
  it('accept after deadline throws InvalidTransition', () => {
    const o = mkOrder({ status: 'offered', driverId: 'd1', offerDeadline: deadline });
    expect(() => applyEvent(o, { type: 'accept', driverId: 'd1' }, new Date(deadline.getTime() + 1))).toThrow(InvalidTransition);
  });
  it('accept by other driver throws InvalidTransition', () => {
    const o = mkOrder({ status: 'offered', driverId: 'd1', offerDeadline: deadline });
    expect(() => applyEvent(o, { type: 'accept', driverId: 'd2' }, now)).toThrow(InvalidTransition);
  });
  it('reject sends to manual and marks everManual', () => {
    const o = mkOrder({ status: 'offered', driverId: 'd1', offerDeadline: deadline });
    const r = applyEvent(o, { type: 'reject', driverId: 'd1', reason: 'rejected' }, now);
    expect(r).toMatchObject({ status: 'manual', driverId: null, offerDeadline: null, everManual: true });
  });
  it('trip lifecycle reaches finished with finishedAt', () => {
    let o = mkOrder({ status: 'assigned', driverId: 'd1' });
    for (const type of ['start_route', 'pickup', 'finish'] as const) o = applyEvent(o, { type, finalFare: 6270 }, now);
    expect(o.finalFare).toBe(6270);
    expect(o.status).toBe('finished');
    expect(o.finishedAt).toEqual(now);
  });
  it('cancel requires non-empty reason', () => {
    expect(() => applyEvent(mkOrder(), { type: 'cancel', reason: '  ' }, now)).toThrow(InvalidTransition);
    expect(applyEvent(mkOrder(), { type: 'cancel', reason: 'cliente' }, now)).toMatchObject({ status: 'cancelled', cancelReason: 'cliente', cancelledAt: now });
  });
  it('cannot cancel finished order', () => {
    expect(() => applyEvent(mkOrder({ status: 'finished' }), { type: 'cancel', reason: 'x' }, now)).toThrow(InvalidTransition);
  });
});
