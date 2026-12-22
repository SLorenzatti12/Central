import { mkdtemp, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createDb } from '../db.js';
import { migrate } from '../migrate.js';
import { buildApp } from '../app.js';
import { getConfig } from '../repos/config.js';
import { createDriver, createOperator, createVehicle, linkDriverVehicle } from '../repos/people.js';

const sql = createDb(process.env.TEST_DATABASE_URL ?? 'postgres://remiseria:remiseria@localhost:5433/remiseria_test');
let audioDir = '';
let app: FastifyInstance; let op = ''; let d1 = ''; let d2 = '';

beforeAll(async () => {
  await migrate(sql);
  app = await buildApp({ sql, eta: { etas: async () => ({ etaSec: new Map(), degraded: false }) }, audioDir: (audioDir = await mkdtemp(join(tmpdir(), 'audio-'))) });
  await app.ready();
});
beforeEach(async () => {
  await sql`truncate sessions, driver_vehicles, drivers, vehicles, operators, messages, config cascade`;
  app.deps.config.current = await getConfig(sql);
  await createOperator(sql, { id: 'op1', username: 'ana', password: 'secreto1', role: 'operator' });
  for (const n of [1, 2]) {
    await createVehicle(sql, { id: `v${n}`, plate: `AAA11${n}`, label: `Auto ${n}` });
    await createDriver(sql, { id: `d${n}`, username: `chofer${n}`, password: 'secreto1', name: `Chofer ${n}` });
    await linkDriverVehicle(sql, `d${n}`, `v${n}`);
  }
  const login = async (kind: string, username: string) =>
    (await app.inject({ method: 'POST', url: `/auth/${kind}/login`, payload: { username, password: 'secreto1' } })).json().token as string;
  op = await login('operator', 'ana'); d1 = await login('driver', 'chofer1'); d2 = await login('driver', 'chofer2');
});
afterAll(async () => { await app.close(); await sql.end(); });

type Msg = Record<string, any>;
async function connect(token: string) {
  const msgs: Msg[] = [];
  const ws = await app.injectWS(`/ws?token=${token}`, {}, { onInit: w => { w.on('message', d => msgs.push(JSON.parse(String(d)))); } });
  const waitFor = async (t: string): Promise<Msg> => {
    for (let i = 0; i < 100; i++) { const m = msgs.find(x => x.t === t); if (m) return m; await new Promise(r => setTimeout(r, 10)); }
    throw new Error(`no llegó ${t}`);
  };
  return { ws, msgs, waitFor };
}
const call = (method: 'GET' | 'POST', url: string, payload?: object, token = op) =>
  app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } });
const audio = (url: string, body: Buffer, token: string, type = 'audio/ogg') =>
  app.inject({ method: 'POST', url, payload: body, headers: { authorization: `Bearer ${token}`, 'content-type': type } });

describe('messages', () => {
  it('broadcast reaches all connected drivers', async () => {
    const [a, b, o] = [await connect(d1), await connect(d2), await connect(op)];
    await o.waitFor('snapshot'); // el servidor ya registró los sockets
    for (let i = 0; i < 100 && !(app.fleet.get('d1') && app.fleet.get('d2')); i++) await new Promise(r => setTimeout(r, 10));
    const r = await call('POST', '/messages', { to: 'all', text: 'Hola a todos' });
    expect(r.statusCode).toBe(201);
    for (const c of [a, b, o]) expect((await c.waitFor('message')).msg).toMatchObject({ from: 'op1', to: 'all', text: 'Hola a todos', audioUrl: null });
    expect((await call('POST', '/messages', { to: 'd1', text: '  ' })).statusCode).toBe(400);
    expect((await call('POST', '/messages', { to: 'nope', text: 'x' })).statusCode).toBe(404);
    expect((await call('POST', '/messages', { to: 'all', text: 'x' }, d1)).statusCode).toBe(403);
    [a, b, o].forEach(c => c.ws.close());
  });

  it('driver audio goes to operators', async () => {
    const o = await connect(op); const other = await connect(d2);
    const r = await audio('/messages/audio?to=operators', Buffer.from('abc'), d1);
    expect(r.statusCode).toBe(201);
    const m = (await o.waitFor('message')).msg;
    expect(m).toMatchObject({ from: 'd1', to: 'operators', text: null });
    expect(m.audioUrl).toMatch(/^\/audio\/.+/);
    expect(other.msgs.find(x => x.t === 'message')).toBeUndefined();
    o.ws.close(); other.ws.close();
  });

  it('driver cannot send audio to another driver (403)', async () => {
    expect((await audio('/messages/audio?to=d2', Buffer.from('abc'), d1)).statusCode).toBe(403);
    expect((await audio('/messages/audio?to=all', Buffer.from('abc'), d1)).statusCode).toBe(403);
  });

  it('audio over 2MB rejected (413)', async () => {
    expect((await audio('/messages/audio?to=operators', Buffer.alloc(2 * 1024 * 1024 + 1), d1)).statusCode).toBe(413);
  });

  it('audio is retrievable after upload', async () => {
    const body = Buffer.from('OggS-bytes');
    const url = (await audio('/messages/audio?to=d1', body, op, 'audio/mpeg')).json().audioUrl as string;
    const g = await call('GET', url, undefined, d1);
    expect(g.statusCode).toBe(200);
    expect(g.headers['content-type']).toBe('audio/mpeg');
    expect(g.rawPayload.equals(body)).toBe(true);
    expect((await call('GET', '/audio/nope')).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401);
    expect((await audio('/messages/audio?to=d1', body, op, 'text/plain')).statusCode).toBe(415);
  });

  it('audio supports byte ranges (iOS AVPlayer needs 206)', async () => {
    const body = Buffer.from('0123456789');
    const url = (await audio('/messages/audio?to=d1', body, op, 'audio/mpeg')).json().audioUrl as string;
    const get = (range: string) => app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${d1}`, range } });
    const r = await get('bytes=0-1');
    expect(r.statusCode).toBe(206);
    expect(r.headers['content-range']).toBe('bytes 0-1/10');
    expect(r.headers['content-type']).toBe('audio/mpeg');
    expect(r.payload).toBe('01');
    expect((await get('bytes=7-')).payload).toBe('789');
    expect((await get('bytes=50-')).statusCode).toBe(416);
  });

  it('audio is only served to operators, recipients and sender (404 otherwise)', async () => {
    const toOps = (await audio('/messages/audio?to=operators', Buffer.from('a'), d1)).json().audioUrl as string;
    const toD1 = (await audio('/messages/audio?to=d1', Buffer.from('b'), op)).json().audioUrl as string;
    const toAll = (await audio('/messages/audio?to=all', Buffer.from('c'), op)).json().audioUrl as string;
    expect((await call('GET', toOps, undefined, d2)).statusCode).toBe(404);
    expect((await call('GET', toD1, undefined, d2)).statusCode).toBe(404);
    expect((await call('GET', toOps, undefined, d1)).statusCode).toBe(200);
    expect((await call('GET', toOps)).statusCode).toBe(200);
    expect((await call('GET', toD1, undefined, d1)).statusCode).toBe(200);
    expect((await call('GET', toAll, undefined, d2)).statusCode).toBe(200);
    await unlink(join(audioDir, (await sql`select audio_path from messages where id = ${toAll.slice(7)}`)[0]!.audio_path));
    expect((await call('GET', toAll)).statusCode).toBe(404);
  });

  it('history filters by recipient and validates since', async () => {
    await call('POST', '/messages', { to: 'd1', text: 'para 1' });
    await call('POST', '/messages', { to: 'd2', text: 'para 2' });
    await call('POST', '/messages', { to: 'all', text: 'todos' });
    await audio('/messages/audio?to=operators', Buffer.from('x'), d1);
    const texts = async (t: string) => (await call('GET', '/messages?since=2020-01-01T00:00:00Z', undefined, t)).json().map((m: Msg) => m.text ?? 'audio');
    expect(await texts(op)).toEqual(['para 1', 'para 2', 'todos', 'audio']);
    expect(await texts(d1)).toEqual(['para 1', 'todos', 'audio']);
    expect(await texts(d2)).toEqual(['para 2', 'todos']);
    expect((await call('GET', '/messages?since=ayer')).statusCode).toBe(400);
    expect((await call('GET', '/messages')).statusCode).toBe(200);
  });
});
