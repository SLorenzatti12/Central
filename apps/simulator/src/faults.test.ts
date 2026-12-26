import net from 'node:net';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { QueueEntry, ToOperator } from '@central/core';
import { createDb } from '../../server/src/db.js';
import { createOsrmEta } from '../../server/src/eta.js';
import { faultProxy } from '../../server/src/faultProxy.js';
import { migrate } from '../../server/src/migrate.js';
import { createDriver, createOperator, createVehicle, linkDriverVehicle } from '../../server/src/repos/people.js';
import { serve } from '../../server/src/serve.js';
import { CENTER, SimDriver, type SimClock } from './driver.js';
import { startOrderGenerator } from './orders.js';
import { mulberry32 } from './sim.js';

// Requiere `docker compose up -d db_test osrm`, igual que e2e.test.ts.
const OSRM_URL = process.env.OSRM_URL ?? 'http://localhost:5001';
const DB_URL = process.env.TEST_DATABASE_URL ?? 'postgres://remiseria:remiseria@localhost:5433/remiseria_test';
const sql = createDb(DB_URL);

const K = 40; // 1 minuto simulado = 1,5 s reales
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const until = async (what: string, ok: () => unknown, ms = 15_000) => {
  for (const t = Date.now(); !await ok(); await sleep(20)) if (Date.now() - t > ms) throw new Error(`No pasó en ${ms} ms: ${what}`);
};
const freePort = () => new Promise<number>(r => { const x = net.createServer().listen(0, '127.0.0.1', () => { const { port } = x.address() as net.AddressInfo; x.close(() => r(port)); }); });

describe('noche de fallas', () => {
  const cleanup: (() => unknown)[] = [];
  afterAll(async () => { for (const f of cleanup.reverse()) await f(); await sql.end(); });

  it('con hora pico y todos los cortes no se pierde nada y todo vuelve solo', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await migrate(sql);
    await sql`truncate order_events, orders, sanctions, rejections, messages, shift_closures, places, sessions, driver_vehicles, drivers, vehicles, operators, config, alerts, live_queue cascade`;

    const t0 = Date.now();
    const clock: SimClock = { now: () => t0 + (Date.now() - t0) * K, scale: K };
    const port = await freePort();
    const db = await faultProxy(0, Number(new URL(DB_URL).port)), osrm = await faultProxy(0, Number(new URL(OSRM_URL).port)), phones = await faultProxy(0, port);
    cleanup.push(() => { db.close(); osrm.close(); phones.close(); });
    const url = new URL(DB_URL); url.host = `127.0.0.1:${db.port}`; url.searchParams.set('idle_in_transaction_session_timeout', '500');
    const start = () => { const x = serve({ url: url.href, port, host: '127.0.0.1', eta: createOsrmEta(`http://127.0.0.1:${osrm.port}`), audioDir: '/tmp', now: () => new Date(clock.now()), pingMs: 10_000 / K, dbDeadMs: 500, retryMs: 100, tickMs: 50 }); x.done.catch(() => {}); return x; };
    let server = start();
    cleanup.push(() => server.stop());
    const base = `http://127.0.0.1:${port}`;
    await until('arranque', () => server.app());

    // --- operadora: carga la zona, contesta "está en la fila" y reconecta como la consola
    await createOperator(sql, { id: 'admin', username: 'admin', password: 'secreto-e2e', role: 'admin' });
    const token = ((await (await fetch(`${base}/auth/operator/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'secreto-e2e' }) })).json()) as { token: string }).token;
    const headers = { 'content-type': 'application/json', authorization: `Bearer ${token}` };
    const d = 0.002;
    const zone = [[-d, -d], [-d, d], [d, d], [d, -d]].map(([la, lo]) => ({ lat: CENTER.lat + la!, lon: CENTER.lon + lo! }));
    expect((await fetch(`${base}/admin/config`, { method: 'PUT', headers, body: JSON.stringify({ centralZone: zone }) })).status).toBeLessThan(300);
    let over = false; let console_: WebSocket;
    const watch = () => {
      if (over) return;
      console_ = new WebSocket(`${base.replace('http', 'ws')}/ws?token=${token}`);
      console_.onmessage = e => {
        const m = JSON.parse(String(e.data)) as ToOperator;
        if (m.t === 'queue_confirm') void fetch(`${base}/orders/${m.orderId}/queue-confirm`, { method: 'POST', headers, body: JSON.stringify({ driverId: m.driverId, present: true }) }).catch(() => {});
      };
      console_.onclose = () => setTimeout(watch, 100);
    };
    watch();
    cleanup.push(() => { over = true; console_.close(); });

    // --- choferes: 10 que trabajan y 2 estacionados en la central toda la noche, que no contestan ofertas
    const sims: SimDriver[] = [];
    const add = async (id: string, seed: number, parked: boolean) => {
      await createDriver(sql, { id, username: id, password: `pw-${id}`, name: id });
      await createVehicle(sql, { id: `v-${id}`, plate: id, label: id });
      await linkDriverVehicle(sql, id, `v-${id}`);
      const s = new SimDriver({ baseUrl: `http://127.0.0.1:${phones.port}`, username: id, password: `pw-${id}`, rng: mulberry32(seed), osrmUrl: OSRM_URL, central: CENTER, clock,
        behavior: parked ? { accept: 0, reject: 0, ignore: 1, dropPerHour: 0 } : { accept: 0.85, reject: 0.05, ignore: 0.1, dropPerHour: 0 } });
      sims.push(s); cleanup.push(() => s.stop());
      if (parked) { s['loitering'] = true; s.pos = CENTER; }
      await s.start();
    };
    const queue = (): QueueEntry[] => server.app()?.fleet.queue() ?? [];
    const place = (id: string) => queue().find(e => e.driverId === id)?.since.getTime();
    for (const id of ['fila1', 'fila2']) { await add(id, 1, true); await until(`${id} en la fila`, () => place(id)); }
    const places = [place('fila1'), place('fila2')];
    await Promise.all(Array.from({ length: 10 }, (_, i) => add(`sim${i + 1}`, 100 + i, false)));

    // --- pedidos: como la consola, reintenta con el mismo id hasta que el servidor contesta
    const loaded = new Map<string, number>(); let inFlight = 0;
    const post = async (body: string): Promise<Response> => {
      inFlight++;
      try {
        for (;;) {
          const r = await fetch(`${base}/orders`, { method: 'POST', headers, body, signal: AbortSignal.timeout(2000) }).catch(() => null);
          if (r && r.status < 500) { const { id } = JSON.parse(body) as { id: string }; if (r.ok) loaded.set(id, (loaded.get(id) ?? 0) + 1); return r; }
          await sleep(100);
        }
      } finally { inFlight--; }
    };
    const outbox = ((u: string, i?: RequestInit) => (i?.method === 'POST' && String(u).endsWith('/orders') ? post(String(i.body)) : fetch(u, i))) as typeof fetch;
    const errors: unknown[] = [];
    const stops = [7, 8].map(seed => startOrderGenerator({ baseUrl: base, token, rng: mulberry32(seed), profile: 'busy', central: CENTER, startMinutes: 3 * 60, inPersonShare: 0.3, clock, fetchImpl: outbox, onError: e => errors.push(e) }));
    cleanup.push(() => stops.forEach(f => f()));

    // --- las fallas
    const outages: { name: string; from: number; to: number }[] = [];
    const took: Record<string, number> = {};
    const fault = async (name: string, cause: () => unknown, ms: number, fix: () => unknown) => {
      await sleep(5000);
      await until('una oferta sin contestar', async () => (await sql`select 1 from orders where status = 'offered'`).length); // cada falla corta una por la mitad
      const from = clock.now();
      await cause(); await sleep(ms); await fix();
      const t = Date.now(), fixed = clock.now(), before = loaded.size;
      await until(`recuperarse de: ${name}`, () => server.app()?.fleet.list().filter(m => m.connected && (server.app()!.hub.view(m).lastFix?.at.getTime() ?? 0) > fixed).length === sims.length);
      const id = crypto.randomUUID();
      await post(JSON.stringify({ id, address: `Después de ${name}`, pickup: CENTER, filters: [], payment: 'cash', prepaid: false, channel: 'phone' }));
      expect(loaded.size).toBeGreaterThan(before);
      took[name] = Date.now() - t;
      outages.push({ name, from, to: clock.now() });
    };
    await fault('base cortada', () => db.mode('cut'), 1500, () => db.mode('ok'));
    await fault('base colgada', () => db.mode('hang'), 1500, () => db.mode('ok'));
    await fault('reinicio', () => server.stop(), 300, () => { server = start(); });
    await fault('teléfonos sin conexión', () => phones.mode('hang'), 100, () => phones.mode('ok'));
    await fault('rutas caídas', () => osrm.mode('cut'), 4000, () => osrm.mode('ok'));

    await sleep(12_000); // 8 minutos simulados más: terminan viajes
    stops.forEach(f => f());
    await until('mandar lo guardado', () => inFlight === 0);
    await sleep(2500); // 100 s simulados: vence lo ofrecido y pasa a manual lo que nadie tomó

    // --- comprobaciones
    const rows = await sql<{ id: string; status: string; driver_id: string | null; updated_at: Date }[]>`select id, status, driver_id, updated_at from orders`;
    const events = await sql<{ order_id: string; at: Date; event: { type: string; driverId?: string; reason?: string; deadline?: string } }[]>`select order_id, at, event from order_events order by id`;
    const rejections = await sql<{ driver_id: string; order_id: string; at: Date }[]>`select driver_id, order_id, at from rejections`;
    const count = rows.reduce<Record<string, number>>((a, r) => (a[r.status] = (a[r.status] ?? 0) + 1, a), {});

    // offer sin respuesta cuyo plazo se cruzó con una caída del servidor
    const down = outages.slice(0, 3);
    let spared = 0;
    for (const [i, e] of events.entries()) {
      if (e.event.type !== 'offer') continue;
      const end = events.slice(i + 1).find(x => x.order_id === e.order_id)!;
      if (end?.event.type !== 'reject' || end.event.reason !== 'timeout') continue;
      if (!down.some(o => e.at.getTime() < o.from && Date.parse(e.event.deadline!) > o.from)) continue;
      spared++;
      expect(rejections.filter(r => r.order_id === e.order_id && r.driver_id === e.event.driverId && Math.abs(r.at.getTime() - end.at.getTime()) < 5000), 'rechazo por una falla').toEqual([]);
    }
    console.log(`noche de fallas: pedidos=${rows.length} ${JSON.stringify(count)} recuperación(ms reales, x${K} = simulados)=${JSON.stringify(took)} ofertas_perdonadas=${spared} rechazos=${rejections.length}`);

    expect(errors).toEqual([]);
    expect(spared).toBeGreaterThan(0); // si no, lo de arriba no probó nada
    expect(rows.length).toBeGreaterThan(25);
    expect(rows.map(r => r.id).sort()).toEqual([...loaded.keys()].sort()); // cada pedido, una sola vez
    expect(rows.filter(r => r.status === 'pending' || (r.status === 'offered' && clock.now() - r.updated_at.getTime() > 60_000))).toEqual([]);
    expect(count.finished ?? 0).toBeGreaterThan(0);
    // ningún viaje quedó huérfano: el teléfono del chofer está haciendo ese mismo viaje
    const doing = new Map(sims.map(s => [s['o'].username, s.mode.k === 'idle' ? null : s.mode.orderId]));
    for (const r of rows.filter(x => ['assigned', 'en_route', 'on_board'].includes(x.status))) expect(doing.get(r.driver_id!), r.id).toBe(r.id);
    // nunca dos viajes a la vez
    const live = new Map<string, string>();
    for (const e of events) {
      if (e.event.type === 'accept') { expect(live.get(e.event.driverId!), `${e.event.driverId} aceptó ${e.order_id} con otro viaje`).toBeUndefined(); live.set(e.event.driverId!, e.order_id); }
      if (e.event.type === 'finish' || e.event.type === 'cancel') for (const [drv, o] of live) if (o === e.order_id) live.delete(drv);
    }
    expect([place('fila1'), place('fila2')]).toEqual(places); // el mismo lugar, desde la misma hora
    for (const [name, ms] of Object.entries(took)) expect(ms * K / 1000, `segundos simulados en volver de: ${name}`).toBeLessThan(120);
  }, 120_000);
});
