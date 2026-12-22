import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createDb } from '../db.js';
import { migrate } from '../migrate.js';
import { buildApp } from '../app.js';
import { getConfig } from '../repos/config.js';
import { createOperator } from '../repos/people.js';
import { insertFix } from '../repos/fixes.js';

const sql = createDb(process.env.TEST_DATABASE_URL ?? 'postgres://remiseria:remiseria@localhost:5433/remiseria_test');
const NOW = new Date('2026-01-01T12:00:00Z');
let app: FastifyInstance; let op = ''; let adm = '';

beforeAll(async () => {
  await migrate(sql);
  app = await buildApp({ sql, eta: { etas: async () => ({ etaSec: new Map(), degraded: false }) }, audioDir: '/tmp', now: () => NOW });
  await app.ready();
});
beforeEach(async () => {
  await sql`truncate sessions, operators, orders, order_events, fixes, config cascade`;
  app.deps.config.current = await getConfig(sql);
  await createOperator(sql, { id: 'op1', username: 'ana', password: 'secreto1', role: 'operator' });
  await createOperator(sql, { id: 'ad1', username: 'root', password: 'secreto1', role: 'admin' });
  const login = async (username: string) =>
    (await app.inject({ method: 'POST', url: '/auth/operator/login', payload: { username, password: 'secreto1' } })).json().token as string;
  op = await login('ana'); adm = await login('root');
});
afterAll(async () => { await app.close(); await sql.end(); });

const get = (url: string, token = op) => app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${token}` } });
const at = (min: number) => new Date(NOW.getTime() + min * 60_000);
const fix = (driverId: string, min: number, lat: number) => insertFix(sql, { driverId, vehicleId: 'v1', at: at(min), lat, lon: 1 });
const ev = (orderId: string, min: number, event: object) =>
  sql`insert into order_events (order_id, at, event, actor) values (${orderId}, ${at(min)}, ${sql.json(event as never)}, 'op1')`;
const order = async (id: string) => {
  await sql`insert into orders (id, status, address, pickup_lat, pickup_lon, payment, prepaid, channel, filters, created_at)
    values (${id}, 'pending', 'X', 0, 0, 'cash', false, 'phone', '{}', ${NOW})`;
};

describe('GET /orders/:id/track', () => {
  it('returns only the fixes of the trip, in order', async () => {
    await order('o1');
    await ev('o1', 0, { type: 'created' }); await ev('o1', 10, { type: 'accept', driverId: 'd1' }); await ev('o1', 30, { type: 'finish' });
    for (const [d, m, lat] of [['d1', 5, 1], ['d1', 20, 3], ['d1', 12, 2], ['d1', 40, 4], ['d2', 15, 9]] as const) await fix(d, m, lat);
    const r = await get('/orders/o1/track');
    expect(r.statusCode).toBe(200);
    expect(r.json().driverId).toBe('d1');
    expect(r.json().points.map((p: { lat: number }) => p.lat)).toEqual([2, 3]);
  });

  it('trip still in progress runs until now', async () => {
    await order('o1');
    await ev('o1', -30, { type: 'accept', driverId: 'd1' });
    await fix('d1', -10, 1); await fix('d1', 10, 2);
    expect((await get('/orders/o1/track')).json().points).toHaveLength(1);
  });

  it('order without driver gives empty points; unknown id gives 404', async () => {
    await order('o1'); await ev('o1', 0, { type: 'created' });
    expect((await get('/orders/o1/track')).json()).toEqual({ driverId: null, points: [] });
    expect((await get('/orders/nope/track')).statusCode).toBe(404);
  });
});

describe('GET /admin/tracks', () => {
  const q = (from: string, to: string) => `/admin/tracks?driverId=d1&from=${from}&to=${to}`;
  it('returns the points of the range', async () => {
    await fix('d1', 1, 1); await fix('d1', 90, 2);
    const r = await get(q(at(0).toISOString(), at(60).toISOString()), adm);
    expect(r.json().points.map((p: { lat: number }) => p.lat)).toEqual([1]);
  });
  it('rejects more than 24 h and invalid dates; operator gets 403', async () => {
    expect((await get(q(at(0).toISOString(), at(25 * 60).toISOString()), adm)).json()).toEqual({ error: 'range_too_long' });
    const bad = await get(q('x', at(1).toISOString()), adm);
    expect([bad.statusCode, bad.json()]).toEqual([400, { error: 'invalid_range' }]);
    expect((await get(q(at(0).toISOString(), at(60).toISOString()), op)).statusCode).toBe(403);
  });
});
