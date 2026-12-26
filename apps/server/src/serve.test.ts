import net from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb } from './db.js';
import { faultProxy } from './faultProxy.js';
import { migrate } from './migrate.js';
import { createDriver, createOperator, createVehicle, linkDriverVehicle } from './repos/people.js';
import { serve } from './serve.js';

const URL_DB = process.env.TEST_DATABASE_URL ?? 'postgres://remiseria:remiseria@localhost:5433/remiseria_test';
const sql = createDb(URL_DB);
let db: Awaited<ReturnType<typeof faultProxy>>;
let s: ReturnType<typeof serve>;
let base = '';

const freePort = () => new Promise<number>(r => { const x = net.createServer().listen(0, '127.0.0.1', () => { const { port } = x.address() as net.AddressInfo; x.close(() => r(port)); }); });
const start = async (port?: number) => {
  const p = port ?? await freePort();
  base = `http://127.0.0.1:${p}`;
  const u = new URL(URL_DB); u.host = `127.0.0.1:${db.port}`;
  s = serve({ url: u.href, port: p, host: '127.0.0.1', eta: { etas: async () => ({ etaSec: new Map(), degraded: false }) }, audioDir: '/tmp', pingMs: 50, dbDeadMs: 500, retryMs: 50 });
  s.done.catch(() => {});
};
const login = async (kind: 'operator' | 'driver') => (await (await fetch(`${base}/auth/${kind}/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'ana', password: 'secreto1' }) })).json() as { token: string }).token;
const up = (ms = 5000) => vi.waitFor(async () => expect(await login('operator')).toBeTruthy(), { timeout: ms, interval: 50 });
const socket = async (token: string) => {
  const w = new WebSocket(`${base.replace('http', 'ws')}/ws?token=${token}`);
  const msgs: { t: string }[] = [];
  w.onmessage = e => { msgs.push(JSON.parse(String(e.data))); };
  const closed = new Promise<void>(r => { w.onclose = () => r(); });
  await new Promise(r => { w.onopen = r; });
  return { w, msgs, closed };
};

beforeAll(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  await migrate(sql);
  await sql`truncate sessions, driver_vehicles, drivers, vehicles, operators, config, orders, live_queue cascade`;
  await createOperator(sql, { id: 'op1', username: 'ana', password: 'secreto1', role: 'operator' });
  await createVehicle(sql, { id: 'v1', plate: 'AAA111', label: 'Auto 1' });
  await createDriver(sql, { id: 'd1', username: 'ana', password: 'secreto1', name: 'Ana' });
  await linkDriverVehicle(sql, 'd1', 'v1');
});
beforeEach(async () => { db = await faultProxy(0, Number(new URL(URL_DB).port)); });
afterEach(async () => { await s.stop(); db.close(); });
afterAll(async () => { await sql.end(); });

describe('serve', () => {
  it('si la base todavía no está, espera y arranca cuando aparece', async () => {
    db.mode('cut'); await start();
    await new Promise(r => setTimeout(r, 300));
    await expect(login('operator')).rejects.toThrow();
    db.mode('ok'); await up();
  });

  it('si la base se cuelga mientras arranca, reintenta', async () => {
    db.mode('hang'); await start();
    await new Promise(r => setTimeout(r, 700)); // más que dbDeadMs
    db.mode('ok'); await up();
  });

  it.each(['cut', 'hang'] as const)('base en falla (%s): desconecta a todos y vuelve sola', async mode => {
    await start(); await up();
    const o = await socket(await login('operator'));
    await vi.waitFor(() => expect(o.msgs.map(m => m.t)).toContain('ping'));
    const first = s.app();
    db.mode(mode);
    await o.closed; // sin esto la consola seguiría diciendo "en línea"
    db.mode('ok'); await up();
    expect(s.app()).not.toBe(first);
  });

  it('una transacción cortada por la mitad no deja un pedido trabado', async () => {
    const past = new Date(Date.now() - 60_000);
    await sql`insert into orders (id, status, address, pickup_lat, pickup_lon, filters, payment, prepaid, channel, driver_id, offer_deadline, ever_manual, created_at, updated_at)
      values ('o1', 'offered', 'a', -31.4, -62.1, '{}', 'cash', false, 'phone', 'd1', ${past}, false, ${past}, ${past})`;
    const u = new URL(URL_DB); u.host = `127.0.0.1:${db.port}`;
    const dead = createDb(u.href);
    await new Promise<void>(r => { dead.begin(async tx => { await tx`select 1 from orders where id = 'o1' for update`; r(); await new Promise(() => {}); }).catch(() => {}); });
    db.mode('hang'); await dead.end({ timeout: 0 }); db.mode('ok'); // la base no se entera de que el otro lado murió
    await start(); await up();
    await vi.waitFor(async () => expect((await sql`select status from orders where id = 'o1'`)[0]!.status).not.toBe('offered'), { timeout: 8000, interval: 100 });
  }, 15_000);

  it('un teléfono mudo no demora el reinicio', async () => {
    await start(); await up();
    const net1 = await faultProxy(0, Number(new URL(base).port));
    const real = base; base = `http://127.0.0.1:${net1.port}`;
    await socket(await login('driver'));
    net1.mode('hang'); base = real;
    const t = Date.now(); await s.stop();
    expect(Date.now() - t).toBeLessThan(2000);
    net1.close();
  });

  it('un teléfono real confirma solo que le llegó la oferta', async () => {
    await start(); await up();
    await socket(await login('driver'));
    await vi.waitFor(() => expect(s.app()!.fleet.get('d1')).toBeDefined());
    s.app()!.hub.toDriver('d1', { t: 'offer', orderId: 'o1' } as never);
    await vi.waitFor(() => expect(s.app()!.hub.delivered.get('d1')).toBe('o1'));
  });

  it('puerto ocupado: error fatal, no reintenta para siempre', async () => {
    const x = net.createServer(); await new Promise<void>(r => x.listen(0, '127.0.0.1', r));
    await start((x.address() as net.AddressInfo).port);
    await expect(s.done).rejects.toThrow(/EADDRINUSE/);
    x.close();
  });
});
