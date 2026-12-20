import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createDb } from '../db.js';
import { migrate } from '../migrate.js';
import { buildApp } from '../app.js';
import { getConfig } from '../repos/config.js';
import { createOperator } from '../repos/people.js';
import { getOrder } from '../repos/orders.js';
import { Conflict } from '../dispatcher.js';

const sql = createDb(process.env.TEST_DATABASE_URL ?? 'postgres://remiseria:remiseria@localhost:5433/remiseria_test');
const NOW = new Date('2026-01-01T12:00:00Z');
let app: FastifyInstance; let op = '';
const fetchImpl = vi.fn(async () => new Response('[]'));

beforeAll(async () => {
  await migrate(sql);
  app = await buildApp({ sql, eta: { etas: async () => ({ etaSec: new Map(), degraded: false }) }, audioDir: '/tmp', now: () => NOW, fetchImpl: fetchImpl as unknown as typeof fetch });
  await app.ready();
});
beforeEach(async () => {
  await sql`truncate sessions, operators, orders, order_events, places, config cascade`;
  app.deps.config.current = await getConfig(sql);
  await createOperator(sql, { id: 'op1', username: 'ana', password: 'secreto1', role: 'operator' });
  op = (await app.inject({ method: 'POST', url: '/auth/operator/login', payload: { username: 'ana', password: 'secreto1' } })).json().token;
  vi.restoreAllMocks();
});
afterAll(async () => { await app.close(); await sql.end(); });

const call = (method: 'GET' | 'POST', url: string, payload?: object, token = op) =>
  app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } });
const base = { address: ' Mitre 100 ', pickup: { lat: -31.43, lon: -62.08 }, filters: [], payment: 'cash', prepaid: false, channel: 'phone', phone: '3564-12 3456', observation: '  ' };

describe('orders api', () => {
  it('requires operator auth', async () => {
    expect((await app.inject({ method: 'POST', url: '/orders', payload: base })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/geocode?q=abc' })).statusCode).toBe(401);
  });

  it('creates pending order and dispatches', async () => {
    const spy = vi.spyOn(app.dispatcher, 'dispatch').mockResolvedValue();
    const r = await call('POST', '/orders', base);
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ status: 'pending', address: 'Mitre 100', observation: null, phone: '3564123456', scheduledAt: null });
    const id = r.json().id;
    expect(spy).toHaveBeenCalledWith(id);
    expect((await getOrder(sql, id))!.status).toBe('pending');
    const [ev] = await sql`select actor from order_events where order_id = ${id}`;
    expect(ev!.actor).toBe('op1');
  });

  it('pushes a new scheduled order to operators', async () => {
    const spy = vi.spyOn(app.hub, 'toOperators');
    const r = await call('POST', '/orders', { ...base, scheduledAt: '2026-01-01T13:00:00Z' });
    expect(spy).toHaveBeenCalledWith({ t: 'order', order: expect.objectContaining({ id: r.json().id, status: 'scheduled' }) });
  });

  it('creates scheduled order without dispatching; past schedule is immediate', async () => {
    const spy = vi.spyOn(app.dispatcher, 'dispatch').mockResolvedValue();
    const fut = await call('POST', '/orders', { ...base, scheduledAt: '2026-01-01T13:00:00Z' });
    expect(fut.json()).toMatchObject({ status: 'scheduled', scheduledAt: '2026-01-01T13:00:00.000Z' });
    expect(spy).not.toHaveBeenCalled();
    const past = await call('POST', '/orders', { ...base, scheduledAt: '2026-01-01T12:00:00Z' });
    expect(past.json().status).toBe('pending');
    expect(spy).toHaveBeenCalledTimes(1);
    expect((await call('POST', '/orders', { ...base, scheduledAt: 'mañana' })).statusCode).toBe(400);
    expect((await call('POST', '/orders', { ...base, scheduledAt: '2026-02-31T10:00:00Z' })).statusCode).toBe(400);
  });

  it('rejects pickup outside city', async () => {
    const r = await call('POST', '/orders', { ...base, pickup: { lat: -34.6, lon: -58.4 } });
    expect(r.statusCode).toBe(400);
    expect(r.json()).toEqual({ error: 'outside_city' });
  });

  it('rejects unknown filter', async () => {
    expect((await call('POST', '/orders', { ...base, filters: ['jacuzzi'] })).statusCode).toBe(400);
  });

  it('cancel without reason 400; unknown order 404; ok cancels', async () => {
    const id = (await call('POST', '/orders', { ...base, scheduledAt: '2026-01-01T13:00:00Z' })).json().id;
    expect((await call('POST', `/orders/${id}/cancel`, { reason: '   ' })).statusCode).toBe(400);
    expect((await call('POST', '/orders/nope/cancel', { reason: 'x' })).statusCode).toBe(404);
    expect((await call('POST', `/orders/${id}/cancel`, { reason: 'cliente' })).statusCode).toBe(200);
    expect((await getOrder(sql, id))!).toMatchObject({ status: 'cancelled', cancelReason: 'cliente' });
    expect((await call('POST', `/orders/${id}/cancel`, { reason: 'otra' })).statusCode).toBe(409);
  });

  it('assign conflict returns 409', async () => {
    const id = (await call('POST', '/orders', { ...base, scheduledAt: '2026-01-01T13:00:00Z' })).json().id;
    vi.spyOn(app.dispatcher, 'manualAssign').mockRejectedValue(new Conflict('movil_unavailable'));
    const r = await call('POST', `/orders/${id}/assign`, { driverId: 'd1' });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toEqual({ error: 'movil_unavailable' });
    expect((await call('POST', '/orders/nope/assign', { driverId: 'd1' })).statusCode).toBe(404);
  });

  it('queue-confirm on a non-pending order returns 409', async () => {
    const id = (await call('POST', '/orders', { ...base, scheduledAt: '2026-01-01T13:00:00Z' })).json().id;
    const r = await call('POST', `/orders/${id}/queue-confirm`, { driverId: 'd1', present: true });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toEqual({ error: 'not_pending' });
  });

  it('queue-confirm delegates; active and phone suggestions work', async () => {
    const id = (await call('POST', '/orders', { ...base, scheduledAt: '2026-01-01T13:00:00Z' })).json().id;
    const spy = vi.spyOn(app.dispatcher, 'confirmQueue').mockResolvedValue();
    expect((await call('POST', `/orders/${id}/queue-confirm`, { driverId: 'd1', present: true })).statusCode).toBe(200);
    expect(spy).toHaveBeenCalledWith(id, 'd1', true);
    expect((await call('GET', '/orders/active')).json().map((o: { id: string }) => o.id)).toContain(id);
    const s = await call('GET', '/suggest/phone/3564-123456');
    expect(s.json()).toEqual([{ address: 'Mitre 100', pickup: { lat: -31.43, lon: -62.08 } }]);
  });

  it('geocode endpoint uses injected fetch', async () => {
    const r = await call('GET', '/geocode?q=zzzz');
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual([]);
    expect(fetchImpl).toHaveBeenCalled();
  });
});
