import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb } from './db.js';
import { migrate } from './migrate.js';
import { geocode } from './geocode.js';
import { insertOrder } from './repos/orders.js';
import type { Order } from '@central/core';

const sql = createDb(process.env.TEST_DATABASE_URL ?? 'postgres://remiseria:remiseria@localhost:5433/remiseria_test');
const osm = (names: string[]) => vi.fn(async () => new Response(JSON.stringify(names.map((n, i) => ({ display_name: n, lat: `-31.4${i}`, lon: '-62.08' })))));
const ord = (id: string, address: string): Order => ({
  id, status: 'finished', address, pickup: { lat: -31.43, lon: -62.08 }, observation: null, filters: [], payment: 'cash', prepaid: false,
  channel: 'phone', phone: null, scheduledAt: null, driverId: null, offerDeadline: null, everManual: false, distanceM: null, startedAt: null, createdByName: null, priority: false, destination: null, dropoff: null, fare: null, finalFare: null, meterFare: null,
  createdAt: new Date('2026-01-01T00:00:00Z'), finishedAt: null, cancelReason: null, cancelledAt: null,
});

beforeAll(() => migrate(sql));
beforeEach(async () => {
  await sql`truncate orders, order_events, places`;
  await sql`insert into places (id, name, address, lat, lon) values ('p1', 'Hospital Iturraspe', 'Bv 25 de Mayo 100', -31.42, -62.08)`;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterAll(async () => { vi.restoreAllMocks(); await sql.end(); });

describe('geocode', () => {
  it('prefers places then history then osm', async () => {
    await insertOrder(sql, ord('o1', 'Hospital Norte 5'), 'op');
    const fetchImpl = osm(['Hospital Viejo, San Francisco']);
    const r = await geocode('hospital', { sql, fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(r.map(x => x.source)).toEqual(['place', 'history', 'osm']);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('bounded=1&countrycodes=ar');
    expect(url).toContain('viewbox=-62.16,-31.36,-62.00,-31.50');
    expect((init.headers as Record<string, string>)['User-Agent']).toBe('remis-central/0.1');
  });

  it('skips osm with 3+ local results or short query; dedupes case-insensitively', async () => {
    for (const a of ['Mitre 1', 'MITRE 1', 'Mitre 2', 'Mitre 3']) await insertOrder(sql, ord(`o${a}`, a), 'op');
    const fetchImpl = osm(['x']);
    const r = await geocode('mitre', { sql, fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(r).toHaveLength(3);
    await geocode('ab', { sql, fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('escapes ilike wildcards', async () => {
    await insertOrder(sql, ord('o1', 'Mitre 1'), 'op');
    expect(await geocode('%%%', { sql, fetchImpl: osm([]) as unknown as typeof fetch })).toEqual([]);
  });

  it('acorta las direcciones de osm a calle y altura, con el nombre del lugar si tiene', async () => {
    const at = { lat: '-31.43', lon: '-62.08' };
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify([
      { ...at, name: '', display_name: '1500, Belgrano, Iturraspe, San Francisco', address: { road: 'Belgrano', house_number: '1500' } },
      { ...at, name: 'Belgrano', display_name: 'Belgrano, Iturraspe, San Francisco', address: { road: 'Belgrano' } },
      { ...at, name: 'Terminal', display_name: 'Terminal, Bv 9 de Julio, San Francisco', address: { road: 'Bv 9 de Julio' } },
      { ...at, name: 'Plaza', display_name: 'Plaza, San Francisco', address: {} },
    ])));
    const r = await geocode('zzz', { sql, fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(r.map(x => x.label)).toEqual(['Belgrano 1500', 'Belgrano', 'Terminal - Bv 9 de Julio', 'Plaza, San Francisco']);
  });

  it('drops malformed or out-of-city osm rows', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify([
      { display_name: 'Bueno', lat: '-31.43', lon: '-62.08' },
      { display_name: 'Malo', lat: 'abc', lon: '-62.08' },
      { display_name: 'Lejos', lat: '-34.6', lon: '-58.4' },
    ])));
    const r = await geocode('zzz', { sql, fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(r).toEqual([{ label: 'Bueno', pickup: { lat: -31.43, lon: -62.08 }, source: 'osm' }]);
  });

  it('survives nominatim failure', async () => {
    const r = await geocode('hospital', { sql, fetchImpl: (async () => { throw new Error('boom'); }) as typeof fetch });
    expect(r.map(x => x.source)).toEqual(['place']);
    expect(console.warn).toHaveBeenCalledTimes(1);
  });
});
