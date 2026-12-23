import { describe, it, expect } from 'vitest';
import { eligible, exclusion, hasSignal, matchesFilters } from './eligibility.js';
import { DEFAULT_CONFIG } from './types.js';
import type { Movil, Order, Sanction } from './types.js';

const now = new Date('2026-01-01T12:00:00Z');
const cfg = DEFAULT_CONFIG;
const pos = { lat: -31.4, lon: -62.08 };
const mkOrder = (p: Partial<Order> = {}): Order => ({
  id: 'o1', status: 'pending', address: 'X 1', pickup: pos,
  observation: null, filters: [], payment: 'cash', prepaid: false, channel: 'phone',
  phone: null, scheduledAt: null, driverId: null, offerDeadline: null, everManual: false, distanceM: null, startedAt: null, createdByName: null, priority: false, destination: null, dropoff: null, fare: null, finalFare: null, meterFare: null,
  createdAt: now, finishedAt: null, cancelReason: null, cancelledAt: null, ...p,
});
const mkMovil = (p: Partial<Movil> = {}): Movil => ({
  driverId: 'd1', vehicleId: 'v1', driverAttrs: [], vehicleAttrs: [],
  state: 'free', connected: true, lastFix: { at: now, pos }, pendingOfferOrderId: null, alert: false, ...p,
});
const ago = (s: number) => new Date(now.getTime() - s * 1000);

describe('hasSignal', () => {
  it('requires signal within 45s', () => {
    expect(hasSignal(mkMovil({ lastFix: { at: ago(45), pos } }), now, cfg)).toBe(true);
    expect(hasSignal(mkMovil({ lastFix: { at: ago(46), pos } }), now, cfg)).toBe(false);
    expect(hasSignal(mkMovil({ lastFix: null }), now, cfg)).toBe(false);
    expect(hasSignal(mkMovil({ connected: false }), now, cfg)).toBe(false);
    expect(hasSignal(mkMovil({ away: true }), now, cfg)).toBe(false);
  });
});

describe('matchesFilters', () => {
  it('filters combine driver and vehicle attrs', () => {
    const m = mkMovil({ driverAttrs: ['female_driver'], vehicleAttrs: ['trunk'] });
    expect(matchesFilters(m, ['female_driver', 'trunk'])).toBe(true);
    expect(matchesFilters(m, ['female_driver', 'vip'])).toBe(false);
  });
});

describe('eligible', () => {
  it('requires free state', () => {
    expect(eligible(mkOrder(), [mkMovil({ state: 'busy' })], [], now, cfg)).toEqual([]);
    expect(eligible(mkOrder(), [mkMovil()], [], now, cfg)).toHaveLength(1);
  });
  it('requires signal within 45s', () => {
    expect(eligible(mkOrder(), [mkMovil({ lastFix: { at: ago(60), pos } })], [], now, cfg)).toEqual([]);
  });
  it('ignoreSignal admits stale fix but still requires connected', () => {
    const stale = mkMovil({ lastFix: { at: ago(60), pos } });
    const off = mkMovil({ driverId: 'd2', connected: false });
    expect(eligible(mkOrder(), [stale, off], [], now, cfg, { ignoreSignal: true })).toEqual([stale]);
  });
  it('excludes moviles with pending offer', () => {
    expect(eligible(mkOrder(), [mkMovil({ pendingOfferOrderId: 'o9' })], [], now, cfg)).toEqual([]);
  });
  it('excludes sanctioned driver', () => {
    const s: Sanction = { id: 's', driverId: 'd1', from: ago(10), until: new Date(now.getTime() + 10_000), kind: 'manual', reason: 'x', createdBy: 'op', liftedAt: null };
    expect(eligible(mkOrder(), [mkMovil()], [s], now, cfg)).toEqual([]);
  });
  it('applies order filters', () => {
    const o = mkOrder({ filters: ['trunk'] });
    expect(eligible(o, [mkMovil()], [], now, cfg)).toEqual([]);
    expect(eligible(o, [mkMovil({ vehicleAttrs: ['trunk'] })], [], now, cfg)).toHaveLength(1);
  });
});

describe('exclusion', () => {
  it('dice por qué un móvil no es candidato, o null si lo es', () => {
    const o = mkOrder({ filters: ['trunk'] });
    const s: Sanction = { id: 's', driverId: 'd1', from: ago(10), until: new Date(now.getTime() + 10_000), kind: 'manual', reason: 'x', createdBy: 'op', liftedAt: null };
    expect(exclusion(mkOrder(), mkMovil(), [], now, cfg)).toBeNull();
    expect(exclusion(o, mkMovil({ state: 'busy' }), [], now, cfg)).toBe('busy');
    expect(exclusion(mkOrder(), mkMovil({ alert: true }), [], now, cfg)).toBe('alert');
    expect(exclusion(o, mkMovil({ connected: false }), [], now, cfg)).toBe('disconnected');
    expect(exclusion(o, mkMovil({ lastFix: { at: ago(60), pos } }), [], now, cfg)).toBe('no_signal');
    expect(exclusion(o, mkMovil({ lastFix: { at: ago(60), pos } }), [], now, cfg, { ignoreSignal: true })).toBe('filters');
    expect(exclusion(o, mkMovil({ pendingOfferOrderId: 'o9' }), [], now, cfg)).toBe('offering');
    expect(exclusion(o, mkMovil(), [s], now, cfg)).toBe('sanctioned');
    expect(exclusion(o, mkMovil(), [], now, cfg)).toBe('filters');
    expect(exclusion(o, mkMovil({ vehicleAttrs: ['trunk'] }), [], now, cfg)).toBeNull();
  });
});
