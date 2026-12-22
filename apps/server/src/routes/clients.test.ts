import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createDb } from '../db.js';
import { migrate } from '../migrate.js';
import { buildApp } from '../app.js';
import { getConfig } from '../repos/config.js';
import { createOperator } from '../repos/people.js';

const sql = createDb(process.env.TEST_DATABASE_URL ?? 'postgres://remiseria:remiseria@localhost:5433/remiseria_test');
let app: FastifyInstance; let op = '';

beforeAll(async () => {
  await migrate(sql);
  app = await buildApp({ sql, eta: { etas: async () => ({ etaSec: new Map(), degraded: false }) }, audioDir: '/tmp', now: () => new Date('2026-01-01T12:00:00Z') });
  await app.ready();
});
beforeEach(async () => {
  await sql`truncate sessions, operators, client_notes, config cascade`;
  app.deps.config.current = await getConfig(sql);
  await createOperator(sql, { id: 'op1', username: 'ana', password: 'secreto1', role: 'operator' });
  op = (await app.inject({ method: 'POST', url: '/auth/operator/login', payload: { username: 'ana', password: 'secreto1' } })).json().token;
});
afterAll(async () => { await app.close(); await sql.end(); });

const call = (method: 'GET' | 'PUT', url: string, payload?: object, token = op) =>
  app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } });

describe('client note api', () => {
  it('requires operator auth', async () => {
    expect((await app.inject({ method: 'GET', url: '/clients/3564123456/note' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'PUT', url: '/clients/3564123456/note', payload: { note: 'x' } })).statusCode).toBe(401);
  });

  it('GET without note returns null', async () => {
    expect((await call('GET', '/clients/3564123456/note')).json()).toEqual({ note: null });
  });

  it('GET without digits returns null', async () => {
    expect((await call('GET', '/clients/abc/note')).json()).toEqual({ note: null });
  });

  it('PUT then GET with a punctuated phone; blank note deletes', async () => {
    const put = await call('PUT', '/clients/3564123456/note', { note: 'Portón verde' });
    expect(put.json()).toEqual({ note: 'Portón verde' });
    expect((await call('GET', `/clients/${encodeURIComponent('3564-12 3456')}/note`)).json()).toEqual({ note: 'Portón verde' });
    expect((await call('PUT', '/clients/3564123456/note', { note: 'Otra' })).json()).toEqual({ note: 'Otra' });
    expect((await call('PUT', '/clients/3564123456/note', { note: '  ' })).json()).toEqual({ note: null });
    expect((await call('GET', '/clients/3564123456/note')).json()).toEqual({ note: null });
  });

  it('rejects a note over 500 characters', async () => {
    expect((await call('PUT', '/clients/3564123456/note', { note: 'x'.repeat(501) })).statusCode).toBe(400);
    expect((await call('PUT', '/clients/3564123456/note', { note: 'x'.repeat(500) })).statusCode).toBe(200);
  });
});
