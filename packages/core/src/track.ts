import type { LatLon } from './types.js';

/** Quieto, el GPS "baila": por debajo de esto no cuenta como avance. */
const MIN_STEP_M = 20;
/** 144 km/h: más rápido es un salto del GPS. */
const MAX_SPEED_MPS = 40;
/** Tiempo sin puntos a partir del cual el tramo se mide por calle. */
export const TRACK_GAP_MS = 45_000;

export function metersBetween(a: LatLon, b: LatLon): number {
  const rad = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lon - a.lon) * rad / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

/** Metros recorridos con señal, y los tramos sin señal (desde, hasta) para medir por calle. */
export function measureTrack(points: (LatLon & { at: Date })[]): { meters: number; gaps: [LatLon, LatLon][] } {
  let meters = 0;
  const gaps: [LatLon, LatLon][] = [];
  let anchor = points[0]; // último punto que sumó
  let prev = points[0]; // último punto creíble
  for (const p of points.slice(1)) {
    const d = metersBetween(anchor!, p);
    const ms = p.at.getTime() - prev!.at.getTime();
    if (d >= MIN_STEP_M && d * 1000 > ms * MAX_SPEED_MPS) continue;
    prev = p;
    if (d < MIN_STEP_M) continue;
    if (ms > TRACK_GAP_MS) gaps.push([{ lat: anchor!.lat, lon: anchor!.lon }, { lat: p.lat, lon: p.lon }]);
    else meters += d;
    anchor = p;
  }
  return { meters, gaps };
}
