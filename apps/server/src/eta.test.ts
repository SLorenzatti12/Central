import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createOsrmEta } from './eta.js';

const ok = (durations: (number | null)[][]) =>
  vi.fn(async (_url: string) => new Response(JSON.stringify({ code: 'Ok', durations })));

const to = { lat: -31.428, lon: -62.083 };
const near = { id: 'near', pos: { lat: -31.429, lon: -62.083 } };
const far = { id: 'far', pos: { lat: -31.4, lon: -62.05 } };

describe('createOsrmEta', () => {
  beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); });

  it('builds table url with lon,lat order', async () => {
    const f = ok([[10], [20]]);
    await createOsrmEta('http://osrm', f as any).etas([near, far], to);
    expect(f.mock.calls[0]![0]).toBe(
      'http://osrm/table/v1/driving/-62.083,-31.429;-62.05,-31.4;-62.083,-31.428?sources=0;1&destinations=2&annotations=duration,distance');
  });

  it('fills distM (meters, rounded) from distances and asks for them', async () => {
    const f = vi.fn(async (_u: string) => new Response(JSON.stringify({ code: 'Ok', durations: [[120]], distances: [[1250.4]] })));
    const r = await createOsrmEta('http://osrm', f as any).etas([near], to);
    expect(r.distM?.get('near')).toBe(1250);
    expect(f.mock.calls[0]![0]).toContain('annotations=duration,distance');
  });

  it('degraded fallback has no distM', async () => {
    const r = await createOsrmEta('http://osrm', vi.fn(async () => { throw new Error('down'); }) as any).etas([near], to);
    expect(r.degraded).toBe(true);
    expect(r.distM).toBeUndefined();
  });

  it('strips trailing slash from baseUrl', async () => {
    const f = ok([[10]]);
    await createOsrmEta('http://osrm/', f as any).etas([near], to);
    expect(f.mock.calls[0]![0]).toMatch(/^http:\/\/osrm\/table\//);
  });

  it('maps durations by id', async () => {
    const r = await createOsrmEta('http://osrm', ok([[10], [20]]) as any).etas([near, far], to);
    expect(r.degraded).toBe(false);
    expect(r.etaSec.get('near')).toBe(10);
    expect(r.etaSec.get('far')).toBe(20);
  });

  it('null duration omitted', async () => {
    const r = await createOsrmEta('http://osrm', ok([[10], [null]]) as any).etas([near, far], to);
    expect(r.etaSec.has('far')).toBe(false);
    expect(r.etaSec.get('near')).toBe(10);
  });

  it.each([
    ['network error', vi.fn(async () => { throw new Error('down'); })],
    ['non-2xx', vi.fn(async () => new Response('x', { status: 500 }))],
    ['non-Ok code', vi.fn(async () => new Response(JSON.stringify({ code: 'NoTable' })))],
    ['empty durations', vi.fn(async () => new Response(JSON.stringify({ code: 'Ok', durations: [] })))],
    ['absent durations', vi.fn(async () => new Response(JSON.stringify({ code: 'Ok' })))],
    ['non-array row', vi.fn(async () => new Response(JSON.stringify({ code: 'Ok', durations: [[1], 5] })))],
    ['malformed json', vi.fn(async () => new Response('not json'))],
  ])('falls back to distance when OSRM fails (%s)', async (_n, f) => {
    const r = await createOsrmEta('http://osrm', f as any).etas([far, near], to);
    expect(r.degraded).toBe(true);
    expect(r.etaSec.get('near')!).toBeLessThan(r.etaSec.get('far')!);
    expect(r.etaSec.get('near')!).toBeGreaterThan(0);
    expect(r.etaSec.size).toBe(2);
  });

  it('empty from returns empty map without calling fetch', async () => {
    const f = vi.fn();
    const r = await createOsrmEta('http://osrm', f as any).etas([], to);
    expect(r.etaSec.size).toBe(0);
    expect(f).not.toHaveBeenCalled();
  });

  it.skipIf(!process.env.OSRM_URL)('real OSRM returns finite positive ETA', async () => {
    const r = await createOsrmEta(process.env.OSRM_URL!).etas(
      [{ id: 'a', pos: { lat: -31.428, lon: -62.083 } }], { lat: -31.425, lon: -62.07 });
    expect(r.degraded).toBe(false);
    expect(Number.isFinite(r.etaSec.get('a'))).toBe(true);
    expect(r.etaSec.get('a')!).toBeGreaterThan(0);
  });
});
