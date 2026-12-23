import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createDb } from '../db.js';
import { migrate } from '../migrate.js';
import { buildApp } from '../app.js';
import { getConfig } from '../repos/config.js';
import { createDriver, createOperator, createVehicle, linkDriverVehicle } from '../repos/people.js';
import { insertOrder } from '../repos/orders.js';

const sql = createDb(process.env.TEST_DATABASE_URL ?? 'postgres://remiseria:remiseria@localhost:5433/remiseria_test');
const NOW = new Date('2026-01-01T12:00:00Z');
let app: FastifyInstance; let op = ''; let dr = '';

beforeAll(async () => {
  await migrate(sql);
  app = await buildApp({ sql, eta: { etas: async () => ({ etaSec: new Map(), degraded: false }) }, audioDir: '/tmp', now: () => NOW });
  await app.ready();
});
beforeEach(async () => {
  await sql`truncate sessions, driver_vehicles, drivers, vehicles, operators, orders, order_events, sanctions, config cascade`;
  app.deps.config.current = await getConfig(sql);
  await app.hub.refreshSanctions();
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

describe('manual sanctions', () => {
  it('manual sanction requires reason', async () => {
    expect((await call('POST', '/sanctions', { driverId: 'd1', minutes: 10, reason: '   ' })).statusCode).toBe(400);
    expect((await call('POST', '/sanctions', { driverId: 'd1', minutes: 0, reason: 'x' })).statusCode).toBe(400);
    expect((await call('POST', '/sanctions', { driverId: 'd1', minutes: 1441, reason: 'x' })).statusCode).toBe(400);
    expect((await call('POST', '/sanctions', { driverId: 'nope', minutes: 10, reason: 'x' })).statusCode).toBe(404);
    expect((await call('POST', '/sanctions', { driverId: 'd1', minutes: 10, reason: 'x' }, dr)).statusCode).toBe(403);
    const r = await call('POST', '/sanctions', { driverId: 'd1', minutes: 10, reason: ' mala conducta ' });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ driverId: 'd1', kind: 'manual', reason: 'mala conducta', createdBy: 'op1', until: '2026-01-01T12:10:00.000Z' });
    expect((await call('GET', '/sanctions/active')).json()).toHaveLength(1);
  });

  async function connectedDriver() {
    const ws = await app.injectWS(`/ws?token=${dr}`);
    ws.send(JSON.stringify({ t: 'fix', lat: -31.43, lon: -62.08 }));
    ws.send(JSON.stringify({ t: 'state', state: 'free' }));
    for (let i = 0; i < 100 && !app.fleet.get('d1')?.lastFix; i++) await new Promise(r => setTimeout(r, 10));
    return ws;
  }
  const manualOrder = async () => {
    await insertOrder(sql, {
      id: 'o1', status: 'manual', address: 'Mitre 100', pickup: { lat: -31.43, lon: -62.08 }, observation: null, filters: [], payment: 'cash',
      prepaid: false, channel: 'phone', phone: null, scheduledAt: null, driverId: null, offerDeadline: null, everManual: true, distanceM: null, startedAt: null, createdByName: null, priority: false, destination: null, dropoff: null, fare: null, finalFare: null, meterFare: null,
      createdAt: NOW, finishedAt: null, cancelReason: null, cancelledAt: null,
    }, 'op1');
  };

  it('sanctioned driver is excluded from dispatch', async () => {
    const ws = await connectedDriver(); await manualOrder();
    const s = await call('POST', '/sanctions', { driverId: 'd1', minutes: 10, reason: 'x' });
    expect(s.statusCode).toBe(201);
    expect(app.hub.view(app.fleet.get('d1')!).sanctioned).toBe(true);
    const r = await call('POST', '/orders/o1/assign', { driverId: 'd1' });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toEqual({ error: 'sanctioned' });
    ws.close();
  });

  it('lift restores eligibility', async () => {
    const ws = await connectedDriver(); await manualOrder();
    const id = (await call('POST', '/sanctions', { driverId: 'd1', minutes: 10, reason: 'x' })).json().id;
    expect((await call('POST', `/sanctions/${id}/lift`)).statusCode).toBe(200);
    expect(app.hub.view(app.fleet.get('d1')!).sanctioned).toBe(false);
    expect((await call('GET', '/sanctions/active')).json()).toEqual([]);
    expect((await call('POST', '/orders/o1/assign', { driverId: 'd1' })).statusCode).toBe(200);
    expect((await call('POST', `/sanctions/${id}/lift`)).statusCode).toBe(409);
    expect((await call('POST', '/sanctions/nope/lift')).statusCode).toBe(404);
    ws.close();
  });
});
