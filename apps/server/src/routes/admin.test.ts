import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createDb } from '../db.js';
import { migrate } from '../migrate.js';
import { buildApp } from '../app.js';
import { getConfig } from '../repos/config.js';
import { createOperator, createVehicle } from '../repos/people.js';

const sql = createDb(process.env.TEST_DATABASE_URL ?? 'postgres://remiseria:remiseria@localhost:5433/remiseria_test');
let app: FastifyInstance;
let adm = ''; let op = '';

beforeAll(async () => {
  await migrate(sql);
  app = await buildApp({ sql, eta: { etas: async () => ({ etaSec: new Map(), degraded: false }) }, audioDir: '/tmp' });
  await app.ready();
});
beforeEach(async () => {
  await sql`truncate sessions, driver_vehicles, drivers, vehicles, operators, places, config cascade`;
  app.deps.config.current = await getConfig(sql); // el holder en memoria no se trunca solo
  await createOperator(sql, { id: 'op1', username: 'ana', password: 'secreto1', role: 'operator' });
  await createOperator(sql, { id: 'ad1', username: 'root', password: 'secreto1', role: 'admin' });
  await createVehicle(sql, { id: 'v1', plate: 'AAA111', label: 'Auto 1' });
  const login = async (username: string) =>
    (await app.inject({ method: 'POST', url: '/auth/operator/login', payload: { username, password: 'secreto1' } })).json().token as string;
  adm = await login('root'); op = await login('ana');
});
afterAll(async () => { await app.close(); await sql.end(); });

const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, token: string, payload?: object) =>
  app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } });

describe('admin', () => {
  it('operator cannot access admin (403)', async () => {
    expect((await call('GET', '/admin/config', op)).statusCode).toBe(403);
    expect((await call('POST', '/admin/places', op, { name: 'a', address: 'b', lat: 0, lon: 0 })).statusCode).toBe(403);
  });

  it('create driver with vehicles', async () => {
    const r = await call('POST', '/admin/drivers', adm, { username: 'juan', password: 'secreto1', name: 'Juan', attrs: ['transfer'], vehicleIds: ['v1'], active: true });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ username: 'juan', attrs: ['transfer'], vehicleIds: ['v1'] });
    expect(JSON.stringify(r.json())).not.toMatch(/pass/);
    const id = r.json().id;
    expect((await call('POST', '/admin/drivers', adm, { username: 'juan', password: 'secreto1', name: 'X' })).statusCode).toBe(409);
    expect((await call('PUT', `/admin/drivers/${id}`, adm, { username: 'juan', name: 'Juan P', vehicleIds: ['nope'] })).statusCode).toBe(400);
    const up = await call('PUT', `/admin/drivers/${id}`, adm, { username: 'juan', name: 'Juan P', password: 'nuevo123', vehicleIds: [] });
    expect(up.json()).toMatchObject({ name: 'Juan P', vehicleIds: [] });
    expect((await app.inject({ method: 'POST', url: '/auth/driver/login', payload: { username: 'juan', password: 'nuevo123' } })).statusCode).toBe(409); // sin auto
    expect((await call('PUT', '/admin/drivers/zzz', adm, { username: 'a', name: 'b' })).statusCode).toBe(404);
    expect((await call('GET', '/admin/drivers', adm)).json()).toHaveLength(1);
  });

  it('rejects vehicle attr on driver', async () => {
    expect((await call('POST', '/admin/drivers', adm, { username: 'x', password: 'secreto1', name: 'X', attrs: ['trunk'] })).statusCode).toBe(400);
    expect((await call('POST', '/admin/vehicles', adm, { plate: 'ZZZ', label: 'Z', attrs: ['transfer'] })).statusCode).toBe(400);
    const ok = await call('POST', '/admin/vehicles', adm, { plate: 'ZZZ', label: 'Z', attrs: ['trunk'] });
    expect(ok.statusCode).toBe(201);
    expect((await call('POST', '/admin/vehicles', adm, { plate: 'ZZZ', label: 'Z2' })).statusCode).toBe(409);
    expect((await call('PUT', `/admin/vehicles/${ok.json().id}`, adm, { plate: 'ZZZ', label: 'Z3', active: false })).json()).toMatchObject({ label: 'Z3', active: false, attrs: ['trunk'] });
    expect((await call('GET', '/admin/vehicles', adm)).json()).toHaveLength(2);
  });

  it('config rejects offerTimeoutSec 5', async () => {
    expect((await call('PUT', '/admin/config', adm, { offerTimeoutSec: 5 })).statusCode).toBe(400);
    expect((await call('PUT', '/admin/config', adm, { centralZone: [{ lat: 0, lon: 0 }] })).statusCode).toBe(400);
    expect((await call('PUT', '/admin/config', adm, { scheduledLeadMin: 121 })).statusCode).toBe(400);
    const ok = await call('PUT', '/admin/config', adm, { offerTimeoutSec: 90 });
    expect(ok.json()).toMatchObject({ offerTimeoutSec: 90, scheduledLeadMin: 15 });
    expect(app.getConfig().offerTimeoutSec).toBe(90);
    expect((await call('GET', '/admin/config', adm)).json().offerTimeoutSec).toBe(90);
  });

  it('places search by name', async () => {
    const p = await call('POST', '/admin/places', adm, { name: 'Terminal 100%', address: 'Av. 1', lat: -31.4, lon: -62.08 });
    await call('POST', '/admin/places', adm, { name: 'Hospital', address: 'Av. 2', lat: -31.42, lon: -62.09 });
    expect((await call('GET', '/places?q=termi', op)).json()).toHaveLength(1);
    expect((await call('GET', '/places?q=%25', op)).json()).toHaveLength(1); // % escapado
    expect((await call('GET', '/places', op)).json()).toHaveLength(2);
    expect((await app.inject({ method: 'GET', url: '/places' })).statusCode).toBe(401);
    expect((await call('PUT', `/admin/places/${p.json().id}`, adm, { name: 'T2', address: 'a', lat: 1, lon: 1 })).json().name).toBe('T2');
    expect((await call('DELETE', `/admin/places/${p.json().id}`, adm)).statusCode).toBe(204);
    expect((await call('DELETE', `/admin/places/${p.json().id}`, adm)).statusCode).toBe(404);
  });

  it('POST driver with unknown vehicle creates nothing', async () => {
    const p = { username: 'ghost', password: 'secreto1', name: 'G', vehicleIds: ['nope'] };
    expect((await call('POST', '/admin/drivers', adm, p)).statusCode).toBe(400);
    expect((await call('GET', '/admin/drivers', adm)).json()).toHaveLength(0);
    expect((await call('POST', '/admin/drivers', adm, { ...p, vehicleIds: ['v1'] })).statusCode).toBe(201);
  });

  it('PUT driver with active null is 400 (no coercion)', async () => {
    const r = await call('POST', '/admin/drivers', adm, { username: 'juan', password: 'secreto1', name: 'Juan' });
    expect((await call('PUT', `/admin/drivers/${r.json().id}`, adm, { username: 'juan', name: 'Juan', active: null })).statusCode).toBe(400);
    expect((await call('GET', '/admin/drivers', adm)).json()[0].active).toBe(true);
  });

  it('auth runs before validation: operator + invalid body is 403, anonymous 401', async () => {
    expect((await call('POST', '/admin/vehicles', op, { bogus: 1 })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/admin/vehicles', payload: { bogus: 1 } })).statusCode).toBe(401);
  });

  it('partially invalid config PUT changes nothing', async () => {
    expect((await call('PUT', '/admin/config', adm, { offerTimeoutSec: 90, scheduledLeadMin: 999 })).statusCode).toBe(400);
    expect((await call('GET', '/admin/config', adm)).json().offerTimeoutSec).toBe(15);
    expect(app.getConfig().offerTimeoutSec).toBe(15);
  });

  it('GET /central-zone responde a operadores', async () => {
    const r = await call('GET', '/central-zone', op);
    expect(r.statusCode).toBe(200);
    expect(r.json().centralZone).toEqual(app.getConfig().centralZone);
    expect((await app.inject({ method: 'GET', url: '/central-zone' })).statusCode).toBe(401);
  });
});
