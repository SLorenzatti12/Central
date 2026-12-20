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
const fakeFetch = (async (url: string) => {
  if (String(url).includes('/auth/driver/login')) return json({ token: 'tok', vehicleId: 'v1' });
  if (String(url).includes('/route/v1/')) return json({ routes: [{ geometry: { coordinates: [[-62.1, -31.4], [-62.1, -31.4005], [-62.1, -31.401]] } }] });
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
const offer = { t: 'offer', orderId: 'o1', address: 'a', observation: null, payment: 'cash', scheduledAt: null, deadline: '' };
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

  it('reconnects after drop', async () => {
    const s = setup({ dropPerHour: 1e6 }); await boot(s);
    await vi.advanceTimersByTimeAsync(11_000); // un fix: corta
    expect(s.sockets[0]!.closed).toBe(true);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(s.sockets.length).toBeGreaterThan(1);
    s.d.stop();
  });
});
