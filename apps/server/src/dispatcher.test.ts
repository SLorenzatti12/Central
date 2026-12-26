import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { LatLon, Order, ToDriver, ToOperator } from '@central/core';
import { createDb } from './db.js';
import { migrate } from './migrate.js';
import { buildApp } from './app.js';
import { insertFix } from './repos/fixes.js';
import { getConfig, saveConfig } from './repos/config.js';
import { getOrder, insertOrder } from './repos/orders.js';
import { loadQueue, saveQueue } from './repos/queue.js';
import { Conflict, Dispatcher } from './dispatcher.js';
import { Fleet } from './fleet.js';
import type { EtaProvider } from './eta.js';

const sql = createDb(process.env.TEST_DATABASE_URL ?? 'postgres://remiseria:remiseria@localhost:5433/remiseria_test');
const T0 = new Date('2026-01-01T12:00:00Z');
let now = T0;
const at = (sec: number) => new Date(now.getTime() + sec * 1000);
// ETA falso: diferencia de latitud con el destino (el más cercano gana).
const eta: EtaProvider = { etas: async (from, to) => ({ etaSec: new Map(from.map(f => [f.id, Math.abs(f.pos.lat - to.lat) * 1000])), degraded: false }) };
let app: FastifyInstance;
let d: Dispatcher;
let toDrv: [string, ToDriver][] = [];
let toOps: ToOperator[] = [];
let n = 0;

const mk = (p: Partial<Order> = {}): Order => ({
  id: `o${++n}`, status: 'pending', address: 'Calle 1', pickup: { lat: 1, lon: 5 },
  observation: null, filters: [], payment: 'cash', prepaid: false, channel: 'phone', phone: null,
  scheduledAt: null, driverId: null, offerDeadline: null, everManual: false, distanceM: null, startedAt: null, createdByName: null, priority: false, destination: null, dropoff: null, fare: null, finalFare: null, meterFare: null,
  createdAt: now, finishedAt: null, cancelReason: null, cancelledAt: null, ...p,
});
const order = async (p: Partial<Order> = {}) => { const o = mk(p); await insertOrder(sql, o, 'op1'); return o; };
const movil = (id: string, pos: LatLon) => {
  app.fleet.connect(id, `v${id}`, { driver: [], vehicle: [] }, id);
  app.fleet.fix(id, pos, now);
};
const status = async (id: string) => (await getOrder(sql, id))!.status;
const offersTo = (id: string) => toDrv.filter(([to, m]) => to === id && m.t === 'offer').map(([, m]) => m);
const rejections = async (driverId: string) => Number((await sql`select count(*) from rejections where driver_id = ${driverId}`)[0]!.count);

beforeAll(async () => {
  await migrate(sql);
  app = await buildApp({ sql, eta, audioDir: '/tmp', now: () => now });
  await app.ready();
  d = app.dispatcher;
  const td = app.hub.toDriver.bind(app.hub); const to = app.hub.toOperators.bind(app.hub);
  app.hub.toDriver = (id, m) => { toDrv.push([id, m]); td(id, m); };
  app.hub.toOperators = m => { toOps.push(m); to(m); };
});
beforeEach(async () => {
  await sql`truncate orders, order_events, sanctions, rejections, config, fixes`;
  await saveConfig(sql, { centralZone: [{ lat: 0, lon: 0 }, { lat: 0, lon: 1 }, { lat: 1, lon: 1 }, { lat: 1, lon: 0 }] });
  app.deps.config.current = await getConfig(sql);
  for (const m of app.fleet.list()) app.fleet.remove(m.driverId);
  now = T0; toDrv = []; toOps = [];
});
afterAll(async () => { await app.close(); await sql.end(); });

describe('dispatcher', () => {
  it('offers to min eta movil', async () => {
    movil('d1', { lat: 0.2, lon: 5 }); movil('d2', { lat: 0.9, lon: 5 });
    const o = await order();
    await d.dispatch(o.id);
    const r = (await getOrder(sql, o.id))!;
    expect(r).toMatchObject({ status: 'offered', driverId: 'd2', offerDeadline: at(15) });
    expect(app.fleet.get('d2')!.pendingOfferOrderId).toBe(o.id);
    expect(offersTo('d2')).toEqual([{ t: 'offer', orderId: o.id, address: 'Calle 1', pickup: { lat: 1, lon: 5 }, observation: null, payment: 'cash', scheduledAt: null, deadline: at(15).toISOString() }]);
    expect(toOps.some(m => m.t === 'order' && m.order.status === 'offered')).toBe(true);
  });

  it('auto dispatch stores distanceM of the chosen movil (db and operators)', async () => {
    movil('a', { lat: 0.9, lon: 5 });
    const eta2: EtaProvider = { etas: async from => ({ etaSec: new Map(from.map(f => [f.id, 10])), distM: new Map([['a', 900]]), degraded: false }) };
    const d2 = new Dispatcher({ sql, fleet: app.fleet, hub: app.hub, eta: eta2, now: () => now });
    const o = await order();
    await d2.dispatch(o.id);
    expect((await getOrder(sql, o.id))!.distanceM).toBe(900);
    expect(toOps.some(m => m.t === 'order' && m.order.distanceM === 900)).toBe(true);
  });

  it('manual assign computes distanceM for that single movil; degraded or throw gives null', async () => {
    const calls: string[][] = [];
    const mkD = (e: EtaProvider) => new Dispatcher({ sql, fleet: app.fleet, hub: app.hub, eta: e, now: () => now });
    const good: EtaProvider = { etas: async from => { calls.push(from.map(f => f.id)); return { etaSec: new Map(), distM: new Map([['d1', 700]]), degraded: false }; } };
    movil('d1', { lat: 0.5, lon: 5 });
    const o1 = await order({ status: 'manual', everManual: true });
    await mkD(good).manualAssign(o1.id, 'd1', 'op1');
    expect(calls).toEqual([['d1']]);
    expect((await getOrder(sql, o1.id))!.distanceM).toBe(700);
    await d.reply('d1', o1.id, false);
    const deg: EtaProvider = { etas: async () => ({ etaSec: new Map([['d1', 5]]), degraded: true }) };
    await mkD(deg).manualAssign(o1.id, 'd1', 'op1');
    expect((await getOrder(sql, o1.id))!.distanceM).toBeNull();
    await d.reply('d1', o1.id, false);
    const boom: EtaProvider = { etas: async () => { throw new Error('x'); } };
    await mkD(boom).manualAssign(o1.id, 'd1', 'op1');
    expect(await status(o1.id)).toBe('offered');
    expect((await getOrder(sql, o1.id))!.distanceM).toBeNull();
  });

  it('manual assign without position gives null distanceM', async () => {
    app.fleet.connect('d1', 'vd1', { driver: [], vehicle: [] }, 'd1');
    const o = await order({ status: 'manual', everManual: true });
    await d.manualAssign(o.id, 'd1', 'op1');
    expect((await getOrder(sql, o.id))!).toMatchObject({ status: 'offered', distanceM: null });
  });

  it('in_person offers to queue head', async () => {
    movil('d1', { lat: 0.5, lon: 0.5 }); movil('d2', { lat: 0.9, lon: 0.9 });
    expect(app.fleet.queue().map(e => e.driverId)).toEqual(['d1', 'd2']);
    const o = await order({ channel: 'in_person', pickup: { lat: 0.9, lon: 0.9 } });
    await d.dispatch(o.id);
    expect((await getOrder(sql, o.id))!.driverId).toBe('d1');
  });

  it('queue head without signal emits queue_confirm; negative confirm skips to next', async () => {
    movil('d1', { lat: 0.5, lon: 0.5 });
    now = at(60);
    movil('d2', { lat: 0.9, lon: 0.9 });
    const o = await order({ channel: 'in_person', pickup: { lat: 0.9, lon: 0.9 } });
    await d.dispatch(o.id);
    expect(toOps).toContainEqual({ t: 'queue_confirm', orderId: o.id, driverId: 'd1' });
    expect(await status(o.id)).toBe('pending');
    await d.confirmQueue(o.id, 'd1', false);
    expect(app.fleet.queue().map(e => e.driverId)).toEqual(['d2']);
    expect((await getOrder(sql, o.id))!.driverId).toBe('d2');
  });

  it('positive queue confirm offers to that driver', async () => {
    movil('d1', { lat: 0.5, lon: 0.5 });
    now = at(60);
    const o = await order({ channel: 'in_person' });
    await d.dispatch(o.id);
    await d.confirmQueue(o.id, 'd1', true);
    expect((await getOrder(sql, o.id))!).toMatchObject({ status: 'offered', driverId: 'd1' });
  });

  it('accept assigns and clears pending offer', async () => {
    movil('d1', { lat: 0.5, lon: 5 });
    const o = await order();
    await d.dispatch(o.id);
    await d.reply('d1', o.id, true);
    await d.reply('d1', o.id, true); // reintento: no debe cerrar como vencida
    expect(toDrv.some(([, m]) => m.t === 'offer_closed' && m.reason === 'timeout')).toBe(false);
    expect((await getOrder(sql, o.id))!).toMatchObject({ status: 'assigned', driverId: 'd1' });
    expect(app.fleet.get('d1')).toMatchObject({ pendingOfferOrderId: null, state: 'busy' });
    expect(toDrv).toContainEqual(['d1', { t: 'offer_closed', orderId: o.id, reason: 'accepted' }]);
  });

  it('reject goes to manual and records rejection', async () => {
    movil('d1', { lat: 0.5, lon: 5 });
    const o = await order();
    await d.dispatch(o.id);
    await d.reply('d1', o.id, false);
    expect(await status(o.id)).toBe('manual');
    expect(await rejections('d1')).toBe(1);
    expect(app.fleet.get('d1')!.pendingOfferOrderId).toBeNull();
    expect(toDrv).toContainEqual(['d1', { t: 'offer_closed', orderId: o.id, reason: 'rejected' }]);
  });

  it('timeout in tick goes to manual', async () => {
    movil('d1', { lat: 0.5, lon: 5 });
    const o = await order();
    await d.dispatch(o.id);
    now = at(14); await d.runTickOnce();
    expect(await status(o.id)).toBe('offered');
    app.hub.delivered.set('d1', o.id);
    now = at(2); await d.runTickOnce();
    expect(await status(o.id)).toBe('manual');
    expect(await rejections('d1')).toBe(1);
    expect(app.fleet.get('d1')!.pendingOfferOrderId).toBeNull();
    expect(toDrv).toContainEqual(['d1', { t: 'offer_closed', orderId: o.id, reason: 'timeout' }]);
  });

  it('destino e importe van recién al aceptar, no en la oferta', async () => {
    movil('d1', { lat: 0.5, lon: 5 });
    const dest = { destination: 'Terminal', dropoff: { lat: 2, lon: 5 }, fare: 6270, prepaid: true };
    const o = await order(dest);
    await d.dispatch(o.id);
    for (const k of Object.keys(dest)) expect(offersTo('d1')[0]).not.toHaveProperty(k);
    await d.reply('d1', o.id, true);
    expect(toDrv).toContainEqual(['d1', { t: 'trip_state', orderId: o.id, status: 'assigned', ...dest }]);
  });

  it('late accept is rejected', async () => {
    movil('d1', { lat: 0.5, lon: 5 });
    const o = await order();
    await d.dispatch(o.id);
    now = at(61);
    await d.reply('d1', o.id, true);
    expect(toDrv).toContainEqual(['d1', { t: 'offer_closed', orderId: o.id, reason: 'timeout' }]);
    expect(app.fleet.get('d1')!.pendingOfferOrderId).toBeNull();
    await d.runTickOnce();
    expect(await status(o.id)).toBe('manual');
  });

  it('third rejection within hour sanctions driver for 15 min', async () => {
    movil('d1', { lat: 0.5, lon: 5 });
    for (let i = 0; i < 3; i++) {
      app.fleet.fix('d1', { lat: 0.5, lon: 5 }, now); // mantiene la señal
      const o = await order();
      await d.dispatch(o.id);
      await d.reply('d1', o.id, false);
      if (i < 2) expect((await sql`select * from sanctions`).length).toBe(0);
      if (i < 2) now = at(600);
    }
    const s = await sql`select * from sanctions`;
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ driver_id: 'd1', kind: 'auto', reason: 'Rechazos reiterados', from_at: now, until: at(900), created_by: null });
    expect(toDrv).toContainEqual(['d1', { t: 'sanctioned', until: at(900).toISOString() }]);
    expect(toOps.some(m => m.t === 'sanction' && m.sanction.driverId === 'd1')).toBe(true);
    expect(toOps.some(m => m.t === 'movil' && m.movil.driverId === 'd1' && m.movil.sanctioned)).toBe(true);
    // sancionado: no recibe ofertas
    const o = await order();
    await d.dispatch(o.id);
    expect(await status(o.id)).toBe('manual');
  });

  it('manual assign is an offer and its rejection counts', async () => {
    movil('d1', { lat: 0.5, lon: 5 });
    const o = await order({ status: 'manual', everManual: true });
    await d.manualAssign(o.id, 'd1', 'op1');
    expect((await getOrder(sql, o.id))!).toMatchObject({ status: 'offered', driverId: 'd1', offerDeadline: at(15) });
    expect(offersTo('d1')).toHaveLength(1);
    await d.reply('d1', o.id, false);
    expect(await status(o.id)).toBe('manual');
    expect(await rejections('d1')).toBe(1);
  });

  it('manual assign to busy movil fails', async () => {
    movil('d1', { lat: 0.5, lon: 5 });
    app.fleet.setState('d1', 'busy', now);
    const o = await order({ status: 'manual' });
    await expect(d.manualAssign(o.id, 'd1', 'op1')).rejects.toMatchObject({ reason: 'movil_unavailable' });
    await expect(d.manualAssign(o.id, 'zz', 'op1')).rejects.toBeInstanceOf(Conflict);
    const p = await order();
    app.fleet.setState('d1', 'free', now);
    await expect(d.manualAssign(p.id, 'd1', 'op1')).rejects.toMatchObject({ reason: 'not_manual' });
    expect(await status(o.id)).toBe('manual');
  });

  it('scheduled order dispatches 15 min before', async () => {
    movil('d1', { lat: 0.5, lon: 5 });
    const o = await order({ status: 'scheduled', scheduledAt: at(20 * 60) });
    await d.runTickOnce();
    expect(await status(o.id)).toBe('scheduled');
    now = at(5 * 60); app.fleet.fix('d1', { lat: 0.5, lon: 5 }, now);
    await d.runTickOnce();
    expect((await getOrder(sql, o.id))!).toMatchObject({ status: 'offered', driverId: 'd1' });
  });

  it('recovers expired offers after restart', async () => {
    const o = await order({ status: 'offered', driverId: 'd1', offerDeadline: at(-1) });
    const fresh = new Dispatcher({ sql, fleet: new Fleet(() => app.getConfig()), hub: app.hub, eta, now: () => now });
    await fresh.runTickOnce();
    expect(await status(o.id)).toBe('manual');
    expect(await rejections('d1')).toBe(0); // venció con el servidor caído: no es culpa del chofer
  });

  it('una oferta que no llegó al teléfono vence sin contar como rechazo, aunque la anterior sí haya llegado', async () => {
    movil('d1', { lat: 0.5, lon: 5 });
    const o = await order();
    await d.dispatch(o.id); app.hub.delivered.set('d1', o.id);
    await d.reply('d1', o.id, false);
    await d.manualAssign(o.id, 'd1', 'op1');
    now = at(16); await d.runTickOnce();
    expect(await status(o.id)).toBe('manual');
    expect(await rejections('d1')).toBe(1); // sólo el "Rechazar"
  });

  describe('arranque', () => {
    const restart = () => { const fleet = new Fleet(() => app.getConfig()); return { fleet, d: new Dispatcher({ sql, fleet, hub: app.hub, eta, now: () => now }) }; };
    const back = (fleet: Fleet, id: string, pos: LatLon) => { fleet.connect(id, `v${id}`, { driver: [], vehicle: [] }, id); fleet.fix(id, pos, now); };

    it('espera 15 s a que reconecten y después ofrece: primero la prioridad, después el más viejo', async () => {
      const viejo = await order(); // pendiente de antes del corte
      now = at(300);
      const { fleet, d: d2 } = restart();
      await d2.resume();
      const nuevo = await order(); now = at(1); const urgente = await order({ priority: true });
      for (const o of [nuevo, urgente]) await d2.dispatch(o.id);
      now = at(13); await d2.runTickOnce();
      for (const o of [viejo, nuevo, urgente]) expect(await status(o.id)).toBe('pending');
      back(fleet, 'd1', { lat: 0.5, lon: 5 }); back(fleet, 'd2', { lat: 0.4, lon: 5 });
      now = at(1); await d2.runTickOnce();
      expect((await getOrder(sql, urgente.id))!).toMatchObject({ status: 'offered', driverId: 'd1' });
      expect((await getOrder(sql, viejo.id))!).toMatchObject({ status: 'offered', driverId: 'd2' });
      expect(await status(nuevo.id)).toBe('manual'); // no quedaban móviles
    });

    it('recupera la fila guardada; a los 2 minutos salen los que no volvieron', async () => {
      await saveQueue(sql, [{ driverId: 'd1', since: T0 }, { driverId: 'd2', since: T0 }]);
      const { fleet, d: d2 } = restart();
      await d2.resume();
      back(fleet, 'd2', { lat: 0.5, lon: 0.5 });
      expect(fleet.queue()).toEqual([{ driverId: 'd2', since: T0 }]);
      now = at(119); await d2.runTickOnce();
      now = at(2); await d2.runTickOnce();
      back(fleet, 'd1', { lat: 0.5, lon: 0.5 }); // tarde: perdió el lugar
      expect(fleet.queue().map(e => e.driverId)).toEqual(['d2', 'd1']);
    });

    it('la fila se guarda sola cuando cambia', async () => {
      movil('d1', { lat: 0.5, lon: 0.5 });
      await vi.waitFor(async () => expect(await loadQueue(sql)).toEqual([{ driverId: 'd1', since: T0 }]));
      app.fleet.setState('d1', 'busy', now);
      await vi.waitFor(async () => expect(await loadQueue(sql)).toEqual([]));
    });
  });

  it('stale pending goes manual in tick', async () => {
    movil('d1', { lat: 0.5, lon: 0.5 });
    now = at(60); // d1 sin señal en la fila → queue_confirm que nadie contesta
    const q = await order({ channel: 'in_person' });
    const lost = await order(); // p.ej. dispatch que falló después de pasar a pending
    await d.dispatch(q.id);
    expect(toOps).toContainEqual({ t: 'queue_confirm', orderId: q.id, driverId: 'd1' });
    now = at(59); await d.runTickOnce();
    expect([await status(q.id), await status(lost.id)]).toEqual(['pending', 'pending']);
    now = at(2); await d.runTickOnce();
    expect([await status(q.id), await status(lost.id)]).toEqual(['manual', 'manual']);
    expect(toOps.some(m => m.t === 'order' && m.order.id === q.id && m.order.status === 'manual')).toBe(true);
    await expect(d.confirmQueue(q.id, 'd1', true)).rejects.toMatchObject({ reason: 'not_pending' }); // respuesta tardía
    expect(await status(q.id)).toBe('manual');
  });

  it('positive confirm on a movil no longer eligible drops it from the queue', async () => {
    movil('d1', { lat: 0.5, lon: 0.5 });
    now = at(60);
    const o = await order({ channel: 'in_person' });
    await d.dispatch(o.id);
    app.fleet.setPendingOffer('d1', 'otro');
    await d.confirmQueue(o.id, 'd1', true);
    expect(app.fleet.queue()).toEqual([]);
    expect(await status(o.id)).toBe('manual');
  });

  it('no candidates goes manual', async () => {
    const o = await order();
    await d.dispatch(o.id);
    expect((await getOrder(sql, o.id))!).toMatchObject({ status: 'manual', everManual: true });
    expect(toOps.some(m => m.t === 'order' && m.order.id === o.id && m.order.status === 'manual')).toBe(true);
  });

  it('concurrent dispatches never double-offer', async () => {
    movil('d1', { lat: 0.5, lon: 5 });
    const a = await order(); const b = await order();
    await Promise.all([d.dispatch(a.id), d.dispatch(a.id), d.dispatch(b.id)]);
    expect(offersTo('d1')).toHaveLength(1);
    expect([await status(a.id), await status(b.id)].sort()).toEqual(['manual', 'offered']);
  });

  it('trip: only the assigned driver; start_route busy, finish free', async () => {
    movil('d1', { lat: 0.5, lon: 5 }); movil('d2', { lat: 0.1, lon: 5 });
    const o = await order();
    await d.dispatch(o.id); await d.reply('d1', o.id, true);
    await d.trip('d2', o.id, 'start_route');
    expect(await status(o.id)).toBe('assigned');
    await d.trip('d1', o.id, 'start_route');
    expect((await getOrder(sql, o.id))!.startedAt).toEqual(now);
    expect(app.fleet.get('d1')!.state).toBe('busy');
    await d.trip('d1', o.id, 'pickup');
    await d.trip('d1', o.id, 'finish');
    expect(await status(o.id)).toBe('finished');
    expect(app.fleet.get('d1')!.state).toBe('free');
    expect(toDrv).toContainEqual(['d1', { t: 'trip_state', orderId: o.id, status: 'finished', destination: null, dropoff: null, fare: null, prepaid: false }]);
  });

  describe('importe final', () => {
    // Viaje con el pasajero a bordo desde T0 y los puntos dados (segundos, metros hacia el norte del origen).
    const M = 1 / 111_195;
    const finish = async (pts: [number, number][], etas: EtaProvider['etas'] = eta.etas) => {
      const dd = new Dispatcher({ sql, fleet: app.fleet, hub: app.hub, eta: { etas }, now: () => now });
      const o = await order({ status: 'en_route', driverId: 'd1', fare: 9999 });
      await dd.trip('d1', o.id, 'pickup');
      for (const [sec, m] of pts) await insertFix(sql, { driverId: 'd1', vehicleId: 'v1', at: at(sec), lat: 1 + m * M, lon: 5 });
      now = at(600);
      await dd.trip('d1', o.id, 'finish');
      return (await getOrder(sql, o.id))!;
    };
    const street = (m: number): EtaProvider['etas'] => async from => ({ etaSec: new Map(), distM: new Map(from.map(f => [f.id, m])), degraded: false });

    it('sale del recorrido, no del estimado, y al chofer no le llega: cobra lo que marca la tickera', async () => {
      const o = await finish([[1, 0], [11, 110], [21, 230], [31, 350.5]]); // 3 cuadras y media: 2200 + 3,7 × 1100
      expect(o).toMatchObject({ status: 'finished', fare: 9999, finalFare: 6270 });
      expect(toDrv.at(-1)![1]).toMatchObject({ t: 'trip_state', status: 'finished' });
      expect(toDrv.at(-1)![1]).not.toHaveProperty('finalFare');
    });
    it('tres cuadras justas no pagan una cuadra empezada por un error de centímetros', async () => {
      expect((await finish([[1, 0], [11, 99.99], [21, 199.99], [31, 299.99]])).finalFare).toBe(2200 + 3 * 1100);
    });
    it('un corte se completa por calle', async () => {
      expect((await finish([[1, 0], [301, 100]], street(1000))).finalFare).toBe(2200 + 10 * 1100);
    });
    it('un corte sin OSRM se mide en línea recta', async () => {
      expect((await finish([[1, 0], [301, 250]], async () => ({ etaSec: new Map(), degraded: true }))).finalFare).toBe(Math.round(2200 + 2.7 * 1100));
    });
    it('un corte al empezar cuenta desde el origen del pedido', async () => {
      expect((await finish([[300, 500]], street(700))).finalFare).toBe(2200 + 7 * 1100);
    });
    it('sin puntos queda sin importe final', async () => {
      expect(await finish([])).toMatchObject({ status: 'finished', finalFare: null });
    });
    it('un error al calcular no impide finalizar', async () => {
      expect(await finish([[1, 0], [301, 100]], async () => { throw new Error('x'); })).toMatchObject({ status: 'finished', finalFare: null });
    });
  });

  it('cancel with pending offer closes it', async () => {
    movil('d1', { lat: 0.5, lon: 5 });
    const o = await order();
    await d.dispatch(o.id);
    await d.cancel(o.id, 'cliente desistió', 'op1');
    expect(await status(o.id)).toBe('cancelled');
    expect(app.fleet.get('d1')!.pendingOfferOrderId).toBeNull();
    expect(toDrv).toContainEqual(['d1', { t: 'offer_closed', orderId: o.id, reason: 'cancelled' }]);
  });

  it('driver offer_reply over the hub reaches the dispatcher', async () => {
    movil('d1', { lat: 0.5, lon: 5 });
    const o = await order();
    await d.dispatch(o.id);
    const hub = app.hub as unknown as { handler: (id: string, m: unknown) => Promise<void> };
    await hub.handler('d1', { t: 'offer_reply', orderId: o.id, accept: true });
    expect(await status(o.id)).toBe('assigned');
  });
});
