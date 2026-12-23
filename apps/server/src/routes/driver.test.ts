import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createDb } from '../db.js';
import { migrate } from '../migrate.js';
import { buildApp } from '../app.js';
import { createDriver, createOperator, createVehicle, linkDriverVehicle } from '../repos/people.js';
import { getOrder, insertOrder } from '../repos/orders.js';
import { insertSanction } from '../repos/sanctions.js';

const sql = createDb(process.env.TEST_DATABASE_URL ?? 'postgres://remiseria:remiseria@localhost:5433/remiseria_test');
const NOW = new Date('2026-01-01T12:00:00Z');
let app: FastifyInstance; let op = ''; let dr = '';

beforeAll(async () => {
  await migrate(sql);
  app = await buildApp({ sql, eta: { etas: async () => ({ etaSec: new Map(), degraded: false }) }, audioDir: '/tmp', now: () => NOW });
  await app.ready();
});
beforeEach(async () => {
  await sql`truncate sessions, driver_vehicles, drivers, vehicles, operators, orders, order_events, sanctions cascade`;
  await createOperator(sql, { id: 'op1', username: 'ana', password: 'secreto1', role: 'operator' });
  await createVehicle(sql, { id: 'v1', plate: 'AAA111', label: 'Auto 1' });
  await createDriver(sql, { id: 'd1', username: 'juan', password: 'secreto1', name: 'Juan' });
  await linkDriverVehicle(sql, 'd1', 'v1');
  const login = async (kind: string, username: string) =>
    (await app.inject({ method: 'POST', url: `/auth/${kind}/login`, payload: { username, password: 'secreto1' } })).json().token as string;
  op = await login('operator', 'ana'); dr = await login('driver', 'juan');
});
afterAll(async () => { await app.close(); await sql.end(); });

const me = (token?: string) =>
  app.inject({ method: 'GET', url: '/driver/me', headers: token ? { authorization: `Bearer ${token}` } : {} });

describe('GET /driver/me', () => {
  it('sin viaje ni sanción devuelve trip null y sanctionedUntil null', async () => {
    const r = await me(dr);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ label: 'Auto 1 · Juan', trip: null, sanctionedUntil: null });
  });

  it('con un pedido en en_route devuelve el viaje', async () => {
    await insertOrder(sql, {
      id: 'o1', status: 'en_route', address: 'Mitre 100', pickup: { lat: -31.43, lon: -62.08 }, observation: 'timbre', filters: [], payment: 'cash',
      prepaid: false, channel: 'phone', phone: null, scheduledAt: null, driverId: 'd1', offerDeadline: null, everManual: false, distanceM: null, startedAt: null, createdByName: null, priority: false, destination: 'Terminal', dropoff: { lat: -31.44, lon: -62.09 }, fare: 6270, finalFare: null, meterFare: null,
      createdAt: NOW, finishedAt: null, cancelReason: null, cancelledAt: null,
    }, 'op1');
    const r = await me(dr);
    expect(r.json().trip).toEqual({
      orderId: 'o1', status: 'en_route', address: 'Mitre 100', pickup: { lat: -31.43, lon: -62.08 },
      observation: 'timbre', payment: 'cash', scheduledAt: null,
      destination: 'Terminal', dropoff: { lat: -31.44, lon: -62.09 }, fare: 6270, prepaid: false,
    });
  });

  it('con sanción vigente devuelve su fin en ISO', async () => {
    const until = new Date(NOW.getTime() + 30 * 60_000);
    await insertSanction(sql, { driverId: 'd1', from: NOW, until: new Date(NOW.getTime() + 10 * 60_000), kind: 'manual', reason: 'x', createdBy: 'op1', liftedAt: null });
    await insertSanction(sql, { driverId: 'd1', from: NOW, until, kind: 'manual', reason: 'y', createdBy: 'op1', liftedAt: null });
    expect((await me(dr)).json().sanctionedUntil).toBe(until.toISOString());
  });

  it('un token de operador recibe 403 y sin token 401', async () => {
    expect((await me(op)).statusCode).toBe(403);
    expect((await me()).statusCode).toBe(401);
  });
});

describe('POST /driver/orders/:id/meter', () => {
  const put = (o: { driverId?: string } = {}) => insertOrder(sql, {
    id: 'o1', status: 'finished', address: 'Mitre 100', pickup: { lat: -31.43, lon: -62.08 }, observation: null, filters: [], payment: 'cash',
    prepaid: false, channel: 'phone', phone: null, scheduledAt: null, driverId: 'd1', offerDeadline: null, everManual: false, distanceM: null, startedAt: null, createdByName: null, priority: false, destination: null, dropoff: null, fare: 6270, finalFare: null, meterFare: null,
    createdAt: NOW, finishedAt: NOW, cancelReason: null, cancelledAt: null, ...o,
  }, 'op1');
  const meter = (amount: unknown, token = dr) => app.inject({ method: 'POST', url: '/driver/orders/o1/meter', headers: { authorization: `Bearer ${token}` }, payload: { amount } });

  it('guarda lo que marcó la tickera, avisa a la central y deja corregirlo', async () => {
    await put();
    const sent = vi.spyOn(app.hub, 'toOperators');
    expect((await meter(7400)).statusCode).toBe(204);
    expect(sent).toHaveBeenCalledWith({ t: 'order', order: expect.objectContaining({ id: 'o1', status: 'finished', fare: 6270, meterFare: 7400 }) });
    sent.mockRestore();
    expect((await meter(7500)).statusCode).toBe(204);
    expect((await getOrder(sql, 'o1'))!.meterFare).toBe(7500);
  });

  it('rechaza importes que no son pesos enteros razonables', async () => {
    await put();
    for (const bad of [0, -1, 10.5, 10_000_001, 'abc', null]) expect((await meter(bad)).statusCode).toBe(400);
    expect((await getOrder(sql, 'o1'))!.meterFare).toBeNull();
  });

  it('sólo el chofer de ese viaje, y sólo si ya terminó', async () => {
    await createDriver(sql, { id: 'd2', username: 'otro', password: 'secreto1', name: 'Otro' });
    await put({ driverId: 'd2' });
    expect((await meter(7400)).statusCode).toBe(404);
    expect((await meter(7400, op)).statusCode).toBe(403);
    await sql`update orders set driver_id = 'd1', status = 'on_board', finished_at = null`;
    expect((await meter(7400)).statusCode).toBe(404);
    expect((await getOrder(sql, 'o1'))!.meterFare).toBeNull();
  });
});
