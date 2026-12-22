import { describe, it, expect } from 'vitest';
import { pointInPolygon, updateQueue, removeFromQueue, type QueueEntry } from './queue.js';
import type { LatLon } from './types.js';

const zone: LatLon[] = [
  { lat: 0, lon: 0 }, { lat: 0, lon: 10 }, { lat: 10, lon: 10 }, { lat: 10, lon: 0 },
];
const inside: LatLon = { lat: 5, lon: 5 };
const outside: LatLon = { lat: 20, lon: 5 };
const t0 = new Date('2026-01-01T12:00:00Z');
const t1 = new Date('2026-01-01T12:05:00Z');

describe('pointInPolygon', () => {
  it('point inside square', () => expect(pointInPolygon(inside, zone)).toBe(true));
  it('point outside square', () => expect(pointInPolygon(outside, zone)).toBe(false));
  it('fewer than 3 points is false', () => expect(pointInPolygon(inside, zone.slice(0, 2))).toBe(false));
});

describe('updateQueue', () => {
  it('free inside joins at end', () => {
    const q: QueueEntry[] = [{ driverId: 'a', since: t0 }];
    expect(updateQueue(q, 'b', inside, 'free', zone, t1)).toEqual([{ driverId: 'a', since: t0 }, { driverId: 'b', since: t1 }]);
    expect(q).toHaveLength(1);
  });
  it('staying inside keeps original since', () => {
    const q: QueueEntry[] = [{ driverId: 'a', since: t0 }];
    expect(updateQueue(q, 'a', inside, 'free', zone, t1)).toEqual([{ driverId: 'a', since: t0 }]);
  });
  it('leaving zone loses place', () => {
    expect(updateQueue([{ driverId: 'a', since: t0 }], 'a', outside, 'free', zone, t1)).toEqual([]);
  });
  it('becoming busy leaves queue', () => {
    expect(updateQueue([{ driverId: 'a', since: t0 }], 'a', inside, 'busy', zone, t1)).toEqual([]);
  });
  it('null position keeps place', () => {
    const q: QueueEntry[] = [{ driverId: 'a', since: t0 }];
    expect(updateQueue(q, 'a', null, 'free', zone, t1)).toEqual(q);
  });
  it('order is by arrival', () => {
    let q: QueueEntry[] = [];
    q = updateQueue(q, 'a', inside, 'free', zone, t0);
    q = updateQueue(q, 'b', inside, 'free', zone, t1);
    q = updateQueue(q, 'a', inside, 'free', zone, t1);
    expect(q.map((e) => e.driverId)).toEqual(['a', 'b']);
  });
});

describe('removeFromQueue', () => {
  it('removes driver without mutating', () => {
    const q: QueueEntry[] = [{ driverId: 'a', since: t0 }, { driverId: 'b', since: t1 }];
    expect(removeFromQueue(q, 'a').map((e) => e.driverId)).toEqual(['b']);
    expect(q).toHaveLength(2);
  });
});
