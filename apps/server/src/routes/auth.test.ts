import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createDb } from '../db.js';
import { migrate } from '../migrate.js';
import { buildApp } from '../app.js';
import { requireAuth } from '../auth.js';
import {
  createDriver, createOperator, createVehicle, linkDriverVehicle,
} from '../repos/people.js';

const sql = createDb(process.env.TEST_DATABASE_URL ?? 'postgres://remiseria:remiseria@localhost:5433/remiseria_test');
let app: FastifyInstance;

beforeAll(async () => {
  await migrate(sql);
  app = await buildApp({ sql, eta: { etas: async () => ({ etaSec: new Map(), degraded: false }) }, audioDir: '/tmp' });
  app.get('/t/admin', { preHandler: requireAuth('admin') }, async req => req.auth);
  app.get('/t/operator', { preHandler: requireAuth('operator') }, async req => req.auth);
  app.get('/t/driver', { preHandler: requireAuth('driver') }, async req => req.auth);
  await app.ready();
});
beforeEach(async () => {
  await sql`truncate sessions, driver_vehicles, drivers, vehicles, operators cascade`;
  await createOperator(sql, { id: 'op1', username: 'ana', password: 'secreto1', role: 'operator' });
  await createOperator(sql, { id: 'ad1', username: 'root', password: 'secreto1', role: 'admin' });
  await createOperator(sql, { id: 'op2', username: 'off', password: 'secreto1', role: 'operator', active: false });
  await createVehicle(sql, { id: 'v1', plate: 'AAA111', label: 'Auto 1' });
  await createVehicle(sql, { id: 'v2', plate: 'BBB222', label: 'Auto 2' });
  await createVehicle(sql, { id: 'v3', plate: 'CCC333', label: 'Auto 3' });
  await createDriver(sql, { id: 'd1', username: 'juan', password: 'secreto1', name: 'Juan' });
  await createDriver(sql, { id: 'd2', username: 'pedro', password: 'secreto1', name: 'Pedro' });
  await createDriver(sql, { id: 'd3', username: 'sinauto', password: 'secreto1', name: 'Sin' });
  await linkDriverVehicle(sql, 'd1', 'v1');
  await linkDriverVehicle(sql, 'd2', 'v1');
  await linkDriverVehicle(sql, 'd2', 'v2');
});
afterAll(async () => { await app.close(); await sql.end(); });

const post = (url: string, payload: unknown, token?: string) =>
  app.inject({ method: 'POST', url, payload: payload as object, headers: token ? { authorization: `Bearer ${token}` } : {} });
const dlogin = (username: string, vehicleId?: string) => post('/auth/driver/login', { username, password: 'secreto1', vehicleId });

describe('people repo', () => {
  it('rejects short passwords', async () => {
    await expect(createOperator(sql, { id: 'x', username: 'x', password: '12345', role: 'operator' })).rejects.toThrow();
  });
});

describe('operator login', () => {
  it('operator login ok and 401 on bad password', async () => {
    const ok = await post('/auth/operator/login', { username: 'ana', password: 'secreto1' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().role).toBe('operator');
    expect(ok.json().token).toMatch(/^[\w-]{43}$/);
    const bad = await post('/auth/operator/login', { username: 'ana', password: 'nope-nope' });
    const nouser = await post('/auth/operator/login', { username: 'zzz', password: 'secreto1' });
    const inactive = await post('/auth/operator/login', { username: 'off', password: 'secreto1' });
    for (const r of [bad, nouser, inactive]) {
      expect(r.statusCode).toBe(401);
      expect(r.json()).toEqual({ error: 'invalid_credentials' });
    }
  });
  it('validates body', async () => {
    expect((await post('/auth/operator/login', { username: 'ana' })).statusCode).toBe(400);
  });
});

describe('driver login', () => {
  it('driver with one vehicle gets it automatically', async () => {
    const r = await dlogin('juan');
    expect(r.statusCode).toBe(200);
    expect(r.json().vehicleId).toBe('v1');
  });
  it('driver with two vehicles must choose', async () => {
    const r = await dlogin('pedro');
    expect(r.statusCode).toBe(409);
    expect(r.json()).toEqual({ error: 'choose_vehicle', vehicles: [{ id: 'v1', label: 'Auto 1' }, { id: 'v2', label: 'Auto 2' }] });
    expect((await dlogin('pedro', 'v2')).json().vehicleId).toBe('v2');
  });
  it('rejects unlinked vehicle, no vehicle, bad credentials', async () => {
    expect((await dlogin('juan', 'v3')).json()).toEqual({ error: 'vehicle_not_allowed' });
    expect((await dlogin('d3x')).json()).toEqual({ error: 'invalid_credentials' });
    const none = await dlogin('sinauto');
    expect(none.statusCode).toBe(409);
    expect(none.json()).toEqual({ error: 'no_vehicle' });
    expect((await post('/auth/driver/login', { username: 'juan', password: 'mala-mala' })).statusCode).toBe(401);
  });
  it('inactive vehicle is not offered', async () => {
    await sql`update vehicles set active = false where id = 'v1'`;
    expect((await dlogin('juan')).json()).toEqual({ error: 'no_vehicle' });
  });
  it('vehicle in use returns 409', async () => {
    expect((await dlogin('juan')).statusCode).toBe(200);
    const r = await dlogin('pedro', 'v1');
    expect(r.statusCode).toBe(409);
    expect(r.json()).toEqual({ error: 'vehicle_in_use' });
  });
  it('same driver can re-login, old token revoked', async () => {
    const a = (await dlogin('juan')).json().token;
    const b = await dlogin('juan');
    expect(b.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/t/driver', headers: { authorization: `Bearer ${a}` } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/t/driver', headers: { authorization: `Bearer ${b.json().token}` } })).statusCode).toBe(200);
  });
  it('logout frees vehicle', async () => {
    const t = (await dlogin('juan')).json().token;
    expect((await post('/auth/logout', {}, t)).statusCode).toBe(200);
    expect((await dlogin('pedro', 'v1')).statusCode).toBe(200);
  });
});

describe('requireAuth', () => {
  const get = (url: string, token?: string) => app.inject({ method: 'GET', url, headers: token ? { authorization: `Bearer ${token}` } : {} });
  it('401 without/with bad token, sets req.auth, 403 on wrong kind', async () => {
    expect((await get('/t/operator')).statusCode).toBe(401);
    expect((await get('/t/operator', 'bogus')).statusCode).toBe(401);
    const op = (await post('/auth/operator/login', { username: 'ana', password: 'secreto1' })).json().token;
    const ad = (await post('/auth/operator/login', { username: 'root', password: 'secreto1' })).json().token;
    const dr = (await dlogin('juan')).json().token;
    expect((await get('/t/operator', op)).json()).toEqual({ kind: 'operator', subjectId: 'op1', vehicleId: null });
    expect((await get('/t/operator', ad)).statusCode).toBe(200);
    expect((await get('/t/admin', ad)).statusCode).toBe(200);
    expect((await get('/t/admin', op)).statusCode).toBe(403);
    expect((await get('/t/operator', dr)).statusCode).toBe(403);
    expect((await get('/t/driver', op)).statusCode).toBe(403);
    expect((await get('/t/driver', dr)).json()).toEqual({ kind: 'driver', subjectId: 'd1', vehicleId: 'v1' });
  });
  it('revoked token gets 401', async () => {
    const op = (await post('/auth/operator/login', { username: 'ana', password: 'secreto1' })).json().token;
    await post('/auth/logout', {}, op);
    expect((await get('/t/operator', op)).statusCode).toBe(401);
  });
});
