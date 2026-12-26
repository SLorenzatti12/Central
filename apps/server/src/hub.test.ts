import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import * as fixesRepo from './repos/fixes.js';
import { createDb } from './db.js';
import { migrate } from './migrate.js';
import { buildApp } from './app.js';
import { getConfig, saveConfig } from './repos/config.js';
import { insertOrder } from './repos/orders.js';
import { createDriver, createOperator, createVehicle, linkDriverVehicle } from './repos/people.js';

vi.mock('./repos/fixes.js', async orig => { const m = await orig<typeof import('./repos/fixes.js')>(); return { ...m, insertFix: vi.fn(m.insertFix) }; });

const sql = createDb(process.env.TEST_DATABASE_URL ?? 'postgres://remiseria:remiseria@localhost:5433/remiseria_test');
let app: FastifyInstance;
let opTok = ''; let drTok = '';

beforeAll(async () => {
  await migrate(sql);
  app = await buildApp({ sql, eta: { etas: async () => ({ etaSec: new Map(), degraded: false }) }, audioDir: '/tmp' });
  await app.ready();
});
beforeEach(async () => {
  await sql`truncate sessions, driver_vehicles, drivers, vehicles, operators, config, orders, fixes cascade`;
  await saveConfig(sql, { centralZone: [{ lat: 0, lon: 0 }, { lat: 0, lon: 1 }, { lat: 1, lon: 1 }, { lat: 1, lon: 0 }] });
  app.deps.config.current = await getConfig(sql);
  for (const d of app.fleet.list()) app.fleet.remove(d.driverId);
  await createOperator(sql, { id: 'op1', username: 'ana', password: 'secreto1', role: 'operator' });
  await createVehicle(sql, { id: 'v1', plate: 'AAA111', label: 'Auto 1' });
  await createDriver(sql, { id: 'd1', username: 'juan', password: 'secreto1', name: 'Juan' });
  await linkDriverVehicle(sql, 'd1', 'v1');
  opTok = (await app.inject({ method: 'POST', url: '/auth/operator/login', payload: { username: 'ana', password: 'secreto1' } })).json().token;
  drTok = (await app.inject({ method: 'POST', url: '/auth/driver/login', payload: { username: 'juan', password: 'secreto1' } })).json().token;
});
afterAll(async () => { await app.close(); await sql.end(); });

type Msg = Record<string, any>;
interface Client { ws: WebSocket; msgs: Msg[]; closed: Promise<number>; waitFor(t: string, from?: number): Promise<Msg> }
// injectWS (de @fastify/websocket): onInit engancha el colector antes de que llegue el primer mensaje.
async function connect(token: string): Promise<Client> {
  const msgs: Msg[] = []; let closed!: Promise<number>;
  const ws = await app.injectWS(`/ws?token=${token}`, {}, { onInit: (w: WebSocket) => {
    w.on('message', d => msgs.push(JSON.parse(String(d))));
    closed = new Promise(r => w.on('close', c => r(c)));
  } });
  const waitFor = async (t: string, from = 0): Promise<Msg> => {
    for (let i = 0; i < 100; i++) { const m = msgs.slice(from).find(x => x.t === t); if (m) return m; await new Promise(r => setTimeout(r, 10)); }
    throw new Error(`no llegó ${t}: ${JSON.stringify(msgs)}`);
  };
  return { ws, msgs, closed, waitFor };
}
const tick = (ms = 50) => new Promise(r => setTimeout(r, ms));

describe('hub', () => {
  it('rejects missing/invalid token with 4401', async () => {
    const c = await connect('nope');
    expect(await c.closed).toBe(4401);
  });

  it('reconnect sends snapshot', async () => {
    const d = await connect(drTok); d.ws.send(JSON.stringify({ t: 'fix', lat: 0.5, lon: 0.5 }));
    const o = await connect(opTok);
    const s = await o.waitFor('snapshot');
    expect(s.moviles).toHaveLength(1);
    expect(s.moviles[0]).toMatchObject({ driverId: 'd1', label: 'Auto 1 · Juan', plate: 'AAA111' });
    expect(s.orders).toEqual([]); expect(s.queue).toHaveLength(1); expect(s.sanctions).toEqual([]);
    o.ws.close();
    const o2 = await connect(opTok);
    expect((await o2.waitFor('snapshot')).moviles).toHaveLength(1);
  });

  it('free movil inside zone joins queue and operators are told', async () => {
    const o = await connect(opTok); await o.waitFor('snapshot');
    const d = await connect(drTok); await tick();
    d.ws.send(JSON.stringify({ t: 'fix', lat: 0.5, lon: 0.5 }));
    const q = await o.waitFor('queue');
    expect(q.queue.map((e: Msg) => e.driverId)).toEqual(['d1']);
    expect((await o.waitFor('movil')).movil.signal).toBeDefined();
  });

  it('al salir de la app queda sin señal en el acto, sin perder la fila; vuelve con otra posición o al reconectarse', async () => {
    const o = await connect(opTok); await o.waitFor('snapshot');
    const d = await connect(drTok);
    const send = async (m: object) => { d.ws.send(JSON.stringify(m)); await tick(); return o.msgs.filter(x => x.t === 'movil').at(-1)!.movil; };
    expect(await send({ t: 'fix', lat: 0.5, lon: 0.5 })).toMatchObject({ signal: true });
    expect(await send({ t: 'away' })).toMatchObject({ connected: true, signal: false });
    expect(app.fleet.queue()).toHaveLength(1);
    expect(await send({ t: 'fix', lat: 0.5, lon: 0.5 })).toMatchObject({ signal: true });
    await send({ t: 'away' });
    await connect(drTok); await tick();
    expect(o.msgs.filter(x => x.t === 'movil').at(-1)!.movil).toMatchObject({ signal: true });
  });

  it('driver reconnect keeps queue place and re-sends pending offer', async () => {
    const d = await connect(drTok); await tick();
    d.ws.send(JSON.stringify({ t: 'fix', lat: 0.5, lon: 0.5 })); await tick();
    app.fleet.setPendingOffer('d1', 'o1');
    const offer = { t: 'offer', orderId: 'o1', address: 'X', observation: null, payment: 'cash', scheduledAt: null, deadline: new Date().toISOString() };
    app.hub.toDriver('d1', offer as any);
    await d.waitFor('offer');
    d.ws.terminate(); await d.closed; await tick(); // corte de red: sin handshake de cierre
    expect(app.fleet.get('d1')?.connected).toBe(false);
    expect(app.fleet.queue()).toHaveLength(1);
    const d2 = await connect(drTok);
    expect(await d2.waitFor('offer')).toMatchObject({ orderId: 'o1' });
    expect(app.fleet.queue()).toHaveLength(1);
  });

  it('new socket for same driver replaces the old one (4000)', async () => {
    const d1 = await connect(drTok); await tick(); const d2 = await connect(drTok);
    expect(await d1.closed).toBe(4000);
    await tick(); expect(app.fleet.get('d1')?.connected).toBe(true);
    void d2;
  });

  it('saves every valid fix with driver, vehicle and exact coordinates; skips out-of-range', async () => {
    const d = await connect(drTok); await tick();
    d.ws.send(JSON.stringify({ t: 'fix', lat: 0.5, lon: 0.25 }));
    d.ws.send(JSON.stringify({ t: 'fix', lat: -31.4271, lon: -62.0834 }));
    d.ws.send(JSON.stringify({ t: 'fix', lat: 200, lon: 0 })); await tick();
    // el insert ya no se espera en el hub: se aguarda a que lleguen las dos filas válidas
    await vi.waitFor(async () => expect(await sql`select 1 from fixes`).toHaveLength(2));
    const rows = await sql`select driver_id, vehicle_id, lat, lon from fixes order by lat desc`;
    expect(rows.map(r => ({ ...r }))).toEqual([
      { driver_id: 'd1', vehicle_id: 'v1', lat: 0.5, lon: 0.25 },
      { driver_id: 'd1', vehicle_id: 'v1', lat: -31.4271, lon: -62.0834 },
    ]);
  });

  it('a failing fix insert still updates the fleet, is logged, and keeps the socket open', async () => {
    const err = vi.spyOn(app.log, 'error').mockImplementation(() => {});
    vi.mocked(fixesRepo.insertFix).mockRejectedValueOnce(new Error('db caída'));
    const d = await connect(drTok); await tick();
    d.ws.send(JSON.stringify({ t: 'fix', lat: 0.5, lon: 0.5 })); await tick();
    expect(app.fleet.get('d1')?.lastFix?.pos).toEqual({ lat: 0.5, lon: 0.5 });
    expect(err).toHaveBeenCalled();
    expect(d.ws.readyState).toBe(d.ws.OPEN);
    err.mockRestore();
  });

  it('invalid driver message is ignored', async () => {
    const d = await connect(drTok); await tick();
    d.ws.send('not json'); d.ws.send(JSON.stringify({ t: 'fix', lat: 'x', lon: 1 }));
    d.ws.send(JSON.stringify({ t: 'state', state: 'busy' })); await tick();
    expect(app.fleet.get('d1')?.state).toBe('busy'); // la conexión sigue y procesa el válido
  });

  it('forwards every parsed message to the registered handler', async () => {
    const got: unknown[] = [];
    app.hub.onDriverMsg(async (id, m) => { got.push([id, m]); });
    const d = await connect(drTok); await tick();
    d.ws.send(JSON.stringify({ t: 'offer_reply', orderId: 'o1', accept: true })); await tick();
    expect(got).toEqual([['d1', { t: 'offer_reply', orderId: 'o1', accept: true }]]);
  });

  it('serializes handler calls per driver', async () => {
    const log: string[] = [];
    app.hub.onDriverMsg(async (_id, m) => {
      if (m.t !== 'offer_reply') return;
      log.push(`start ${m.orderId}`); if (m.orderId === 'o1') await tick(40); log.push(`end ${m.orderId}`);
    });
    const d = await connect(drTok); await tick();
    d.ws.send(JSON.stringify({ t: 'offer_reply', orderId: 'o1', accept: true }));
    d.ws.send(JSON.stringify({ t: 'offer_reply', orderId: 'o2', accept: true }));
    await tick(120);
    expect(log).toEqual(['start o1', 'end o1', 'start o2', 'end o2']);
  });

  it('restart resumes unexpired offer on driver reconnect', async () => {
    const mk = (id: string, p: object) => ({ id, status: 'pending', address: 'Calle 1', pickup: { lat: 0.5, lon: 0.5 },
      observation: null, filters: [], payment: 'cash', prepaid: false, channel: 'phone', phone: null, scheduledAt: null,
      driverId: null, offerDeadline: null, everManual: false, distanceM: null, startedAt: null, createdByName: null, priority: false, destination: null, dropoff: null, fare: null, finalFare: null, meterFare: null, createdAt: new Date(), finishedAt: null, cancelReason: null, cancelledAt: null, ...p } as const);
    const deadline = new Date(Date.now() + 30_000);
    await insertOrder(sql, { ...mk('o1', { status: 'offered', driverId: 'd1', offerDeadline: deadline }) } as never, 'op1');
    await insertOrder(sql, mk('o2', {}) as never, 'op1');
    const old = app; // servidor "reiniciado": flota y hub nuevos
    app = await buildApp({ sql, eta: { etas: async from => ({ etaSec: new Map(from.map(f => [f.id, 1])), degraded: false }) }, audioDir: '/tmp' });
    try {
      await app.ready();
      const d = await connect(drTok);
      expect(await d.waitFor('offer')).toMatchObject({ orderId: 'o1', deadline: deadline.toISOString() });
      expect(app.fleet.get('d1')?.pendingOfferOrderId).toBe('o1');
      d.ws.send(JSON.stringify({ t: 'fix', lat: 0.5, lon: 0.5 })); await tick();
      await app.dispatcher.dispatch('o2');
      expect((await sql`select status from orders where id = 'o2'`)[0]!.status).toBe('manual');
    } finally { await app.close(); app = old; }
  });

  it('restart: driver mid-trip reconnects busy and gets trip_state', async () => {
    const mk = (id: string, p: object) => ({ id, status: 'pending', address: 'Calle 1', pickup: { lat: 0.5, lon: 0.5 },
      observation: null, filters: [], payment: 'cash', prepaid: false, channel: 'phone', phone: null, scheduledAt: null,
      driverId: null, offerDeadline: null, everManual: false, distanceM: null, startedAt: null, createdByName: null, priority: false, destination: null, dropoff: null, fare: null, finalFare: null, meterFare: null, createdAt: new Date(), finishedAt: null, cancelReason: null, cancelledAt: null, ...p } as const);
    await insertOrder(sql, mk('o1', { status: 'on_board', driverId: 'd1', destination: 'Terminal', dropoff: { lat: 0.6, lon: 0.6 }, fare: 6270 }) as never, 'op1');
    const old = app;
    app = await buildApp({ sql, eta: { etas: async () => ({ etaSec: new Map(), degraded: false }) }, audioDir: '/tmp' });
    try {
      await app.ready();
      const d = await connect(drTok);
      expect(await d.waitFor('trip_state')).toEqual({ t: 'trip_state', orderId: 'o1', status: 'on_board', destination: 'Terminal', dropoff: { lat: 0.6, lon: 0.6 }, fare: 6270, prepaid: false });
      expect(app.fleet.get('d1')?.state).toBe('busy');
      d.ws.send(JSON.stringify({ t: 'fix', lat: 0.5, lon: 0.5 })); await tick();
      expect(app.fleet.queue()).toEqual([]);
    } finally { await app.close(); app = old; }
  });

  const base = { status: 'pending', address: 'Calle 1', pickup: { lat: 0.5, lon: 0.5 }, observation: null, filters: [], payment: 'cash', prepaid: false, channel: 'phone', phone: null, scheduledAt: null,
    driverId: null, offerDeadline: null, everManual: false, distanceM: null, startedAt: null, createdByName: null, priority: false, destination: null, dropoff: null, fare: null, finalFare: null, meterFare: null, finishedAt: null, cancelReason: null, cancelledAt: null };

  it('con un viaje asignado sigue ocupado aunque el teléfono diga "libre", y se le vuelve a mandar', async () => {
    const d = await connect(drTok); await tick();
    await insertOrder(sql, { ...base, id: 'o1', status: 'assigned', driverId: 'd1', createdAt: new Date() } as never, 'op1');
    d.ws.send(JSON.stringify({ t: 'state', state: 'free' }));
    expect(await d.waitFor('trip_state')).toMatchObject({ orderId: 'o1', status: 'assigned' });
    expect(app.fleet.get('d1')?.state).toBe('busy');
  });

  it('anota la oferta que llegó al teléfono; una nueva la borra hasta que llegue', async () => {
    const d = await connect(drTok); await tick();
    d.ws.on('ping', x => d.ws.pong(x)); // el cliente de injectWS no contesta solo; uno real, sí
    app.hub.toDriver('d1', { t: 'offer', orderId: 'o1' } as never);
    await vi.waitFor(() => expect(app.hub.delivered.get('d1')).toBe('o1'));
    d.ws.terminate(); await d.closed; await tick();
    app.hub.toDriver('d1', { t: 'offer', orderId: 'o2' } as never); await tick();
    expect(app.hub.delivered.has('d1')).toBe(false);
  });

  it('si falla al procesar la respuesta, corta la conexión para que el teléfono reintente y no le cuenta la oferta', async () => {
    app.hub.onDriverMsg(async () => { throw new Error('base caída'); });
    const d = await connect(drTok); await tick();
    app.hub.delivered.set('d1', 'o1');
    d.ws.send(JSON.stringify({ t: 'offer_reply', orderId: 'o1', accept: true }));
    expect(await d.closed).toBe(1011);
    expect(app.hub.delivered.has('d1')).toBe(false);
    app.hub.onDriverMsg(async () => {});
  });

  it('logout removes the driver, closes the socket and tells operators', async () => {
    const o = await connect(opTok); await o.waitFor('snapshot');
    const d = await connect(drTok); await tick();
    d.ws.send(JSON.stringify({ t: 'fix', lat: 0.5, lon: 0.5 })); await o.waitFor('queue');
    await app.inject({ method: 'POST', url: '/auth/logout', headers: { authorization: `Bearer ${drTok}` } });
    expect((await o.waitFor('movil_gone')).driverId).toBe('d1');
    await d.closed;
    expect(app.fleet.get('d1')).toBeUndefined(); expect(app.fleet.queue()).toEqual([]);
  });
});
