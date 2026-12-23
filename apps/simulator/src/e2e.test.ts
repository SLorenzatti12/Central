import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../server/src/app.js';
import { createDb } from '../../server/src/db.js';
import { createOsrmEta } from '../../server/src/eta.js';
import { migrate } from '../../server/src/migrate.js';
import { activeOrders } from '../../server/src/repos/orders.js';
import { createDriver, createOperator, createVehicle, linkDriverVehicle } from '../../server/src/repos/people.js';
import { startTick } from '../../server/src/tick.js';
import { CENTER, SimDriver, type Behavior, type SimClock } from './driver.js';
import { startOrderGenerator } from './orders.js';
import { mulberry32 } from './sim.js';

// Requiere `docker compose up -d db_test osrm` (OSRM_URL, default http://localhost:5001).
const OSRM_URL = process.env.OSRM_URL ?? 'http://localhost:5001';
const sql = createDb(process.env.TEST_DATABASE_URL ?? 'postgres://remiseria:remiseria@localhost:5433/remiseria_test');

const K = 240; // 2 h simuladas ~ 30 s reales
const SIM_MINUTES = 120;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

describe('simulador de punta a punta', () => {
  let app: Awaited<ReturnType<typeof buildApp>> | undefined;
  let stopTick = () => {};
  const sims: SimDriver[] = [];
  let stopOrders = () => {};

  afterAll(async () => {
    stopOrders(); sims.forEach(s => s.stop()); stopTick();
    await app?.close();
    await sql.end();
  });

  it('no order is ever lost under simulated night', async () => {
    try { await fetch(`${OSRM_URL}/route/v1/driving/-62.07,-31.43;-62.08,-31.44`); }
    catch { throw new Error(`OSRM no responde en ${OSRM_URL}: levantarlo con "docker compose up -d osrm" (OSRM_URL/OSRM_PORT=5001 en macOS)`); }

    const central = CENTER;

    await migrate(sql);
    await sql`truncate order_events, orders, sanctions, rejections, messages, shift_closures, places, sessions, driver_vehicles, drivers, vehicles, operators, config cascade`;

    const realStart = Date.now();
    const clock: SimClock = { now: () => realStart + (Date.now() - realStart) * K, scale: K };
    const a = app = await buildApp({ sql, eta: createOsrmEta(OSRM_URL), now: () => new Date(clock.now()), audioDir: '/tmp', fetchImpl: fetch });
    // Hecho de campo: quién estaba en la fila de la central en el instante de cada oferta.
    const offers: { orderId: string; driverId: string; inQueue: boolean }[] = [];
    const toDriver = a.hub.toDriver.bind(a.hub);
    a.hub.toDriver = (driverId, msg) => {
      if (msg.t === 'offer') offers.push({ orderId: msg.orderId, driverId, inQueue: a.fleet.queue().some(e => e.driverId === driverId) });
      toDriver(driverId, msg);
    };
    // La operadora contesta "sí, está en la fila". A 240x una pausa de 190 ms ya deja a un móvil "sin señal", y sin respuesta el pedido pasaba a manual.
    const toOperators = a.hub.toOperators.bind(a.hub);
    a.hub.toOperators = msg => {
      toOperators(msg);
      if (msg.t === 'queue_confirm') void a.dispatcher.confirmQueue(msg.orderId, msg.driverId, true).catch(() => {}); // el pedido pudo cambiar mientras tanto
    };
    stopTick = startTick(a.dispatcher, 50);
    await a.listen({ host: '127.0.0.1', port: 0 });
    const baseUrl = `http://127.0.0.1:${(a.server.address() as { port: number }).port}`;

    await createOperator(sql, { id: 'admin', username: 'admin', password: 'secreto-e2e', role: 'admin' });
    const token = ((await (await fetch(`${baseUrl}/auth/operator/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'secreto-e2e' }),
    })).json()) as { token: string }).token;
    const d = 0.002; // zona de la central: ~450 m de lado
    const zone = [[-d, -d], [-d, d], [d, d], [d, -d]].map(([la, lo]) => ({ lat: central.lat + la!, lon: central.lon + lo! }));
    const put = await fetch(`${baseUrl}/admin/config`, {
      method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ centralZone: zone }),
    });
    expect(put.status).toBeLessThan(300);

    const normal: Behavior = { accept: 0.75, reject: 0.1, ignore: 0.15, dropPerHour: 0.5 };
    const bad: Behavior = { accept: 0.05, reject: 0.25, ignore: 0.7, dropPerHour: 0.5 }; // 2 de 10: casi nunca aceptan
    for (let i = 1; i <= 10; i++) {
      const username = `sim${i}`;
      await createDriver(sql, { id: username, username, password: `pw-${username}`, name: `Sim ${i}` });
      await createVehicle(sql, { id: `v${i}`, plate: `SIM${i}`, label: `Sim ${i}` });
      await linkDriverVehicle(sql, username, `v${i}`);
      sims.push(new SimDriver({ baseUrl, username, password: `pw-${username}`, rng: mulberry32(100 + i), osrmUrl: OSRM_URL, central, clock, behavior: i <= 2 ? bad : normal }));
    }
    await Promise.all(sims.map(s => s.start()));

    let created = 0; const errors: unknown[] = [];
    const countingFetch: typeof fetch = async (url, init) => {
      const r = await fetch(url, init);
      if (init?.method === 'POST' && String(url).endsWith('/orders') && r.status === 201) created++;
      return r;
    };

    // Determinista: con la fila ocupada, un pedido en persona explícito (antes del azar) debe ofrecerse a un móvil que estaba en ella.
    // Tiene que estar estacionado (se queda 3 min o más): uno de paso puede salir de la fila justo antes del despacho.
    const ready = () => a.fleet.queue().some(e => { const m = a.fleet.get(e.driverId); return sims[Number(e.driverId.slice(3)) - 1]!['loitering'] && !!m && m.connected && !m.pendingOfferOrderId && !a.hub.view(m).sanctioned; });
    for (let t = 0; !ready(); t += 100) {
      if (t > 30_000) throw new Error('Ningún móvil quedó elegible en la fila de la central en 30 s');
      await sleep(100);
    }
    const explicit = await fetch(`${baseUrl}/orders`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ address: 'Central (explícito)', pickup: central, filters: [], payment: 'cash', prepaid: false, channel: 'in_person' }),
    });
    expect(explicit.status).toBe(201);
    const explicitId = ((await explicit.json()) as { id: string }).id;
    created++;
    // Arranca 03:00 para que el pico x4 del perfil busy caiga dentro de la ventana.
    stopOrders = startOrderGenerator({ baseUrl, token, rng: mulberry32(7), profile: 'busy', central, startMinutes: 3 * 60, inPersonShare: 0.3, clock, fetchImpl: countingFetch, onError: e => errors.push(e) });
    await sleep(SIM_MINUTES * 60_000 / K);
    stopOrders(); sims.forEach(s => s.stop());
    await sleep(500); // deja terminar POST/despachos en vuelo

    // Un tick final con la hora capturada antes: nada vencido puede quedar ofrecido.
    const before = clock.now();
    await a.dispatcher.runTickOnce();
    const rows = await sql<{ id: string; status: string; channel: string; offer_deadline: Date | null }[]>`select id, status, channel, offer_deadline from orders`;
    const events = await sql<{ order_id: string; type: string }[]>`select order_id, event->>'type' as type from order_events order by id`;
    const autoSanctions = (await sql`select 1 from sanctions where kind = 'auto'`).length;
    const active = new Set((await activeOrders(sql, new Date(clock.now()))).map(o => o.id));
    const finished = rows.filter(r => r.status === 'finished');
    const inPersonFromQueue = offers.filter(o => o.inQueue && rows.find(r => r.id === o.orderId)?.channel === 'in_person').length;
    console.log(`e2e: pedidos=${created} terminados=${finished.length} sanciones_auto=${autoSanctions} ofertas=${offers.length} in_person_ofrecidos_desde_fila=${inPersonFromQueue} errores=${errors.length}`);

    expect(errors).toEqual([]);
    expect(created).toBeGreaterThan(20);
    expect(rows).toHaveLength(created);
    expect(rows.filter(r => r.status === 'offered' && r.offer_deadline!.getTime() < before - 2000)).toEqual([]);
    expect(rows.filter(r => !['finished', 'cancelled'].includes(r.status) && !active.has(r.id))).toEqual([]);
    expect(finished.length).toBeGreaterThan(0);
    const FLOW = ['offer', 'accept', 'start_route', 'pickup', 'finish'];
    for (const o of finished) {
      // Un pedido puede haber pasado por rechazos antes: el último tramo es el flujo completo en orden.
      const seq = events.filter(e => e.order_id === o.id && FLOW.includes(e.type)).map(e => e.type);
      expect(seq.slice(-5), o.id).toEqual(FLOW);
    }
    expect(offers.filter(o => o.orderId === explicitId && o.inQueue).length).toBeGreaterThan(0);
    expect(autoSanctions).toBeGreaterThan(0);
  }, 120_000);
});
