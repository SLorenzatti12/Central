import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createDb } from '../db.js';
import { migrate } from '../migrate.js';
import { buildApp } from '../app.js';
import { getConfig } from '../repos/config.js';
import { createDriver, createOperator, createVehicle, linkDriverVehicle } from '../repos/people.js';
import { insertOrder } from '../repos/orders.js';

const sql = createDb(process.env.TEST_DATABASE_URL ?? 'postgres://remiseria:remiseria@localhost:5433/remiseria_test');
let NOW = new Date('2026-01-01T12:00:00Z');
const H = 3_600_000;
let app: FastifyInstance; let op = ''; let dr = '';

beforeAll(async () => {
  await migrate(sql);
  app = await buildApp({ sql, eta: { etas: async () => ({ etaSec: new Map(), degraded: false }) }, audioDir: '/tmp', now: () => NOW });
  await app.ready();
});
beforeEach(async () => {
  NOW = new Date('2026-01-01T12:00:00Z');
  await sql`truncate sessions, driver_vehicles, drivers, vehicles, operators, orders, order_events, shift_closures, config cascade`;
  app.deps.config.current = await getConfig(sql);
  await createOperator(sql, { id: 'op1', username: 'ana', password: 'secreto1', role: 'operator' });
  await createVehicle(sql, { id: 'v1', plate: 'AAA111', label: 'Auto 1' });
  await createDriver(sql, { id: 'd1', username: 'juan', password: 'secreto1', name: 'Juan' });
  await linkDriverVehicle(sql, 'd1', 'v1');
  const login = async (kind: string, username: string) =>
    (await app.inject({ method: 'POST', url: `/auth/${kind}/login`, payload: { username, password: 'secreto1' } })).json().token as string;
  op = await login('operator', 'ana'); dr = await login('driver', 'juan');
});
afterAll(async () => { await app.close(); await sql.end(); });

const call = (method: 'GET' | 'POST', url: string, payload?: object, token = op) =>
  app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } });

const finished = (id: string, at: Date, everManual = false) => insertOrder(sql, {
  id, status: 'finished', address: 'Mitre 100', pickup: { lat: -31.43, lon: -62.08 }, observation: null, filters: [], payment: 'cash',
  prepaid: false, channel: 'phone', phone: null, scheduledAt: null, driverId: 'd1', offerDeadline: null, everManual, distanceM: null, startedAt: null, createdByName: null, priority: false, destination: null, dropoff: null, fare: null, finalFare: null, meterFare: null,
  createdAt: new Date(at.getTime() - 600_000), finishedAt: at, cancelReason: null, cancelledAt: null,
}, 'op1');

describe('shift', () => {
  it('summary covers since last closure', async () => {
    await finished('old', new Date(NOW.getTime() - 20 * H));
    await finished('recent', new Date(NOW.getTime() - 2 * H));
    let r = (await call('GET', '/shift/summary')).json();
    expect(r.from).toBe(new Date(NOW.getTime() - 12 * H).toISOString());
    expect(r.to).toBe(NOW.toISOString());
    expect(r.summary.finishedAuto).toBe(1);

    await call('POST', '/shift/close', { lostItems: '', complaints: '', notes: '' });
    NOW = new Date(NOW.getTime() + H);
    await finished('after', new Date(NOW.getTime() - 600_000), true);
    r = (await call('GET', '/shift/summary')).json();
    expect(r.from).toBe('2026-01-01T12:00:00.000Z');
    expect(r.summary).toMatchObject({ finishedAuto: 0, finishedManual: 1 });
    expect((await call('GET', '/shift/summary', undefined, dr)).statusCode).toBe(403);
  });

  it('close persists server-computed summary', async () => {
    await finished('a', new Date(NOW.getTime() - H));
    // a client-supplied summary is stripped by the schema and never trusted
    const ok = await call('POST', '/shift/close', { lostItems: ' paraguas ', complaints: '', notes: 'ok', summary: { finishedAuto: 99 } });
    expect(ok.statusCode).toBe(201);
    expect(ok.json()).toMatchObject({ operatorId: 'op1', lostItems: 'paraguas', complaints: '', notes: 'ok', summary: { finishedAuto: 1 },
      from: new Date(NOW.getTime() - 12 * H).toISOString(), closedAt: NOW.toISOString() });
    const [row] = await sql`select * from shift_closures`;
    expect(row!.summary.finishedAuto).toBe(1);
    expect((await call('POST', '/shift/close', { lostItems: '', complaints: '', notes: '' }, dr)).statusCode).toBe(403);
    expect((await call('POST', '/shift/close', { lostItems: 'x'.repeat(5001), complaints: '', notes: '' })).statusCode).toBe(400);
  });

  it('concurrent closes produce contiguous windows', async () => {
    const rs = await Promise.all([1, 2].map(() => call('POST', '/shift/close', { lostItems: '', complaints: '', notes: '' })));
    const [a, b] = rs.map(x => x.json()).sort((x, y) => x.from.localeCompare(y.from));
    expect(b.from).toBe(a.closedAt);
  });

  it('last returns most recent closure', async () => {
    expect((await call('GET', '/shift/last')).json()).toEqual({ closure: null });
    await call('POST', '/shift/close', { lostItems: '', complaints: '', notes: 'uno' });
    NOW = new Date(NOW.getTime() + H);
    await call('POST', '/shift/close', { lostItems: '', complaints: '', notes: 'dos' });
    const r = (await call('GET', '/shift/last')).json();
    expect(r.closure.notes).toBe('dos');
    expect(r.closure.closedAt).toBe(NOW.toISOString());
  });
});
