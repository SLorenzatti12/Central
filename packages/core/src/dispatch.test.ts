import { describe, it, expect } from 'vitest';
import { decideDispatch } from './dispatch.js';
import { DEFAULT_CONFIG } from './types.js';
import type { Movil, Order } from './types.js';

const now = new Date('2026-01-01T12:00:00Z');
const cfg = DEFAULT_CONFIG;
const pos = { lat: -31.4, lon: -62.08 };
const mkOrder = (p: Partial<Order> = {}): Order => ({
  id: 'o1', status: 'pending', address: 'X 1', pickup: pos,
  observation: null, filters: [], payment: 'cash', prepaid: false, channel: 'in_person',
  phone: null, scheduledAt: null, driverId: null, offerDeadline: null, everManual: false, distanceM: null, startedAt: null, createdByName: null, priority: false, destination: null, dropoff: null, fare: null, finalFare: null, meterFare: null,
  createdAt: now, finishedAt: null, cancelReason: null, cancelledAt: null, ...p,
});
const mkMovil = (id: string, p: Partial<Movil> = {}): Movil => ({
  driverId: id, vehicleId: 'v' + id, driverAttrs: [], vehicleAttrs: [],
  state: 'free', connected: true, lastFix: { at: now, pos }, pendingOfferOrderId: null, alert: false, ...p,
});
const q = (...ids: string[]) => ids.map((driverId) => ({ driverId, since: now }));
const run = (o: Partial<Parameters<typeof decideDispatch>[0]>) =>
  decideDispatch({ order: mkOrder(), moviles: [], queue: [], sanctions: [], etaSec: new Map(), now, cfg, ...o });

describe('decideDispatch', () => {
  it('in_person uses queue head over closer movil', () => {
    expect(run({ moviles: [mkMovil('a'), mkMovil('b')], queue: q('a'), etaSec: new Map([['a', 900], ['b', 60]]) }))
      .toEqual({ kind: 'offer', driverId: 'a', via: 'queue' });
  });
  it('queue head without signal asks confirmation', () => {
    const stale = new Date(now.getTime() - 120_000);
    expect(run({ moviles: [mkMovil('a', { lastFix: { at: stale, pos } })], queue: q('a') }))
      .toEqual({ kind: 'confirm_queue', driverId: 'a' });
  });
  it('skipQueue moves to next in queue', () => {
    expect(run({ moviles: [mkMovil('a'), mkMovil('b')], queue: q('a', 'b'), skipQueue: new Set(['a']) }))
      .toEqual({ kind: 'offer', driverId: 'b', via: 'queue' });
  });
  it('queue head not matching filters is skipped', () => {
    expect(run({ order: mkOrder({ filters: ['trunk'] }), moviles: [mkMovil('a'), mkMovil('b', { vehicleAttrs: ['trunk'] })], queue: q('a', 'b') }))
      .toEqual({ kind: 'offer', driverId: 'b', via: 'queue' });
  });
  it('non in_person ignores queue and picks min eta', () => {
    expect(run({ order: mkOrder({ channel: 'phone' }), moviles: [mkMovil('a'), mkMovil('b')], queue: q('a'), etaSec: new Map([['a', 300], ['b', 100]]) }))
      .toEqual({ kind: 'offer', driverId: 'b', via: 'eta' });
  });
  it('eta ties go to lowest driverId', () => {
    expect(run({ order: mkOrder({ channel: 'phone' }), moviles: [mkMovil('b'), mkMovil('a')], etaSec: new Map([['a', 100], ['b', 100]]) }))
      .toEqual({ kind: 'offer', driverId: 'a', via: 'eta' });
  });
  it('movil without eta is not chosen', () => {
    expect(run({ order: mkOrder({ channel: 'phone' }), moviles: [mkMovil('a'), mkMovil('b')], etaSec: new Map([['b', 500]]) }))
      .toEqual({ kind: 'offer', driverId: 'b', via: 'eta' });
  });
  it('excludes moviles with pending offer', () => {
    expect(run({ order: mkOrder({ channel: 'phone' }), moviles: [mkMovil('a', { pendingOfferOrderId: 'o2' }), mkMovil('b')], etaSec: new Map([['a', 10], ['b', 500]]) }))
      .toEqual({ kind: 'offer', driverId: 'b', via: 'eta' });
  });
  it('no candidates goes manual', () => {
    expect(run({ moviles: [mkMovil('a', { state: 'busy' })], queue: q('a'), etaSec: new Map([['a', 10]]) }))
      .toEqual({ kind: 'manual', reason: 'no_candidates' });
  });
});
