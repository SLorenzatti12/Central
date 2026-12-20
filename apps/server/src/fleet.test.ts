import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '@central/core';
import { Fleet } from './fleet.js';

const zone = [{ lat: 0, lon: 0 }, { lat: 0, lon: 1 }, { lat: 1, lon: 1 }, { lat: 1, lon: 0 }];
const inside = { lat: 0.5, lon: 0.5 }; const outside = { lat: 5, lon: 5 };
const t = new Date('2026-01-01T10:00:00Z');
const mk = () => {
  const f = new Fleet(() => ({ ...DEFAULT_CONFIG, centralZone: zone }));
  f.connect('d1', 'v1', { driver: [], vehicle: [] }, 'Auto 1 · Juan');
  return f;
};

describe('fleet', () => {
  it('free movil inside zone joins queue', () => {
    const f = mk();
    f.setState('d1', 'free', t); f.fix('d1', inside, t);
    expect(f.queue().map(e => e.driverId)).toEqual(['d1']);
    f.fix('d1', outside, t);
    expect(f.queue()).toEqual([]);
  });

  it('reconnect keeps queue place', () => {
    const f = mk();
    f.setState('d1', 'free', t); f.fix('d1', inside, t);
    f.disconnect('d1');
    expect(f.get('d1')?.connected).toBe(false);
    const m = f.connect('d1', 'v1', { driver: [], vehicle: [] }, 'x');
    expect(m.connected).toBe(true);
    expect(f.queue()).toHaveLength(1);
  });

  it('logout removes from queue', () => {
    const f = mk();
    f.setState('d1', 'free', t); f.fix('d1', inside, t);
    f.remove('d1');
    expect(f.get('d1')).toBeUndefined();
    expect(f.queue()).toEqual([]);
  });

  it('becoming busy leaves queue even without new fix', () => {
    const f = mk();
    f.setState('d1', 'free', t); f.fix('d1', inside, t);
    f.setState('d1', 'busy', t);
    expect(f.queue()).toEqual([]);
    f.setState('d1', 'free', t); // vuelve libre con su última posición dentro de la zona
    expect(f.queue()).toHaveLength(1);
  });

  it('pending offer is kept across reconnect', () => {
    const f = mk();
    f.setPendingOffer('d1', 'o1'); f.disconnect('d1');
    expect(f.connect('d1', 'v1', { driver: [], vehicle: [] }, 'x').pendingOfferOrderId).toBe('o1');
  });
});
