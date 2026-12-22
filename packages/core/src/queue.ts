import type { LatLon } from './types.js';

export type QueueEntry = { driverId: string; since: Date };

// Ray casting: lon is x, lat is y.
export function pointInPolygon(p: LatLon, poly: LatLon[]): boolean {
  if (poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if ((a.lat > p.lat) !== (b.lat > p.lat) && p.lon < ((b.lon - a.lon) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lon) inside = !inside;
  }
  return inside;
}

export function updateQueue(
  queue: QueueEntry[], driverId: string, pos: LatLon | null,
  state: 'free' | 'busy', zone: LatLon[], now: Date,
): QueueEntry[] {
  if (pos === null) return [...queue];
  if (state !== 'free' || !pointInPolygon(pos, zone)) return removeFromQueue(queue, driverId);
  return queue.some((e) => e.driverId === driverId) ? [...queue] : [...queue, { driverId, since: now }];
}

export function removeFromQueue(queue: QueueEntry[], driverId: string): QueueEntry[] {
  return queue.filter((e) => e.driverId !== driverId);
}
