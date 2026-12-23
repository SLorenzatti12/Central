import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SimDriver, type WsLike } from './driver.js';

class FakeWs implements WsLike {
  onopen: (() => void) | null = null; onmessage: ((e: { data: unknown }) => void) | null = null; onclose: (() => void) | null = null;
  sent: Array<Record<string, unknown>> = []; closed = false;
  send(d: string) { this.sent.push(JSON.parse(d)); }
  close() { this.closed = true; this.onclose?.(); }
  open() { this.onopen?.(); }
  push(m: object) { this.onmessage?.({ data: JSON.stringify(m) }); }
  types() { return this.sent.filter(m => m.t !== 'fix').map(m => (m.t === 'trip' ? `trip:${m.step}` : m.t === 'state' ? `state:${m.state}` : m.t)); }
}

const json = (b: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => b }) as Response;
const urls: string[] = [];
const fakeFetch = (async (url: string) => {
  urls.push(String(url));
  if (String(url).includes('/auth/driver/login')) return json({ token: 'tok', vehicleId: 'v1' });
  if (String(url).includes('/route/v1/')) { // ruta recta hacia el destino pedido
    const [a, b] = String(url).split('/driving/')[1]!.split('?')[0]!.split(';').map(s => s.split(',').map(Number) as [number, number]);
    return json({ routes: [{ geometry: { coordinates: [a, b] } }] });
  }
  return json({}, false);
}) as unknown as typeof fetch;

const setup = (behavior: Partial<{ accept: number; reject: number; ignore: number; dropPerHour: number }>, roll = 0.1) => {
  const sockets: FakeWs[] = [];
  const d = new SimDriver({
    baseUrl: 'http://x', username: 'sim01', password: 'pw', rng: () => roll, osrmUrl: 'http://osrm',
    behavior: { accept: 0.7, reject: 0.2, ignore: 0.1, dropPerHour: 0, ...behavior },
    wsFactory: () => { const w = new FakeWs(); sockets.push(w); return w; }, fetchImpl: fakeFetch,
  });
  return { d, sockets };
};
const offer = { t: 'offer', orderId: 'o1', address: 'a', pickup: { lat: -31.45, lon: -62.05 }, observation: null, payment: 'cash', scheduledAt: null, deadline: '' };
const boot = async (s: ReturnType<typeof setup>) => { await s.d.start(); s.sockets[0]!.open(); await vi.advanceTimersByTimeAsync(0); return s.sockets[0]!; };

describe('SimDriver', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('accepts offer when roll below accept', async () => {
    const s = setup({}); const ws = await boot(s);
    ws.push(offer); await vi.advanceTimersByTimeAsync(25_000);
    expect(ws.sent).toContainEqual({ t: 'offer_reply', orderId: 'o1', accept: true });
    s.d.stop();
  });

  it('rejects offer when roll in reject band', async () => {
    const s = setup({}, 0.8); const ws = await boot(s);
    ws.push(offer); await vi.advanceTimersByTimeAsync(25_000);
    expect(ws.sent).toContainEqual({ t: 'offer_reply', orderId: 'o1', accept: false });
    s.d.stop();
  });

  it('ignores offer when roll in ignore band', async () => {
    const s = setup({}, 0.95); const ws = await boot(s);
    ws.push(offer); await vi.advanceTimersByTimeAsync(120_000);
    expect(ws.sent.some(m => m.t === 'offer_reply')).toBe(false);
    s.d.stop();
  });

  it('completes trip lifecycle in order', async () => {
    const s = setup({}); const ws = await boot(s);
    ws.push(offer); await vi.advanceTimersByTimeAsync(40 * 60_000);
    expect(ws.types()).toEqual(['offer_reply', 'trip:start_route', 'trip:pickup', 'trip:finish', 'state:free']);
    s.d.stop();
  });

  it('drives to offer.pickup', async () => {
    const s = setup({}); const ws = await boot(s);
    ws.push(offer); await vi.advanceTimersByTimeAsync(25_000);
    expect(urls.some(u => u.includes(';-62.05,-31.45?'))).toBe(true);
    s.d.stop();
  });

  it('abandons the trip on offer_closed timeout', async () => {
    const s = setup({}); const ws = await boot(s);
    ws.push(offer); await vi.advanceTimersByTimeAsync(8_000);
    ws.push({ t: 'offer_closed', orderId: 'o1', reason: 'timeout' }); await vi.advanceTimersByTimeAsync(40 * 60_000);
    expect(ws.types()).toEqual(['offer_reply', 'trip:start_route']);
    s.d.stop();
  });

  it('abandons the trip on trip_state cancelled', async () => {
    const s = setup({}); const ws = await boot(s);
    ws.push(offer); await vi.advanceTimersByTimeAsync(8_000);
    ws.push({ t: 'trip_state', orderId: 'o1', status: 'cancelled', destination: null, dropoff: null, fare: null, finalFare: null, prepaid: false }); await vi.advanceTimersByTimeAsync(40 * 60_000);
    expect(ws.types()).toEqual(['offer_reply', 'trip:start_route']);
    s.d.stop();
  });

  it('loiters at the central before roaming again', async () => {
    // con rng constante 0.1 la posición inicial y el primer destino coinciden: se usa como central
    const p = { lat: -31.5 + 0.1 * 0.14, lon: -62.16 + 0.1 * 0.16 };
    const d = new SimDriver({ baseUrl: 'http://x', username: 'u', password: 'p', rng: () => 0.1, osrmUrl: 'http://osrm', central: p,
      behavior: { accept: 0, reject: 0, ignore: 1, dropPerHour: 0 }, wsFactory: () => new FakeWs(), fetchImpl: fakeFetch });
    await d.start(); await vi.advanceTimersByTimeAsync(11_000);
    const n = urls.length;
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(urls.length).toBe(n); // 3 min: sigue quieto
    await vi.advanceTimersByTimeAsync(2 * 60_000); // loiter = 4.2 min
    expect(urls.length).toBeGreaterThan(n);
    d.stop();
  });

  it('loiters at a central that sits ~45 m off the road where the route ends', async () => {
    const p = { lat: -31.5 + 0.1 * 0.14, lon: -62.16 + 0.1 * 0.16 };
    const d = new SimDriver({ baseUrl: 'http://x', username: 'u', password: 'p', rng: () => 0.1, osrmUrl: 'http://osrm', central: { lat: p.lat + 0.0004, lon: p.lon },
      behavior: { accept: 0, reject: 0, ignore: 1, dropPerHour: 0 }, wsFactory: () => new FakeWs(), fetchImpl: fakeFetch });
    await d.start(); await vi.advanceTimersByTimeAsync(11_000);
    const n = urls.length;
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(urls.length).toBe(n); // sigue quieto: contó como llegada
    d.stop();
  });

  it('reconnects after drop', async () => {
    const s = setup({ dropPerHour: 1e6 }); await boot(s);
    await vi.advanceTimersByTimeAsync(11_000); // un fix: corta
    expect(s.sockets[0]!.closed).toBe(true);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(s.sockets.length).toBeGreaterThan(1);
    s.d.stop();
  });
});
