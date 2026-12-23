import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { ToDriver, ToOperator } from '@central/core';
import { createDb } from '../db.js';
import { migrate } from '../migrate.js';
import { buildApp, type AppDeps } from '../app.js';
import { createDriver, createOperator, createVehicle, linkDriverVehicle } from '../repos/people.js';
import { getOrder } from '../repos/orders.js';
import { openAlerts } from '../repos/alerts.js';

const sql = createDb(process.env.TEST_DATABASE_URL ?? 'postgres://remiseria:remiseria@localhost:5433/remiseria_test');
const NOW = new Date('2026-01-01T12:00:00Z');
const deps: AppDeps = { sql, eta: { etas: async from => ({ etaSec: new Map(from.map(f => [f.id, 1])), degraded: false }) }, audioDir: '/tmp', now: () => NOW };
let app: FastifyInstance; let op = ''; let dr = '';
let toDrv: ToDriver[] = []; let toOps: ToOperator[] = [];

const spy = (a: FastifyInstance) => {
  const td = a.hub.toDriver.bind(a.hub), to = a.hub.toOperators.bind(a.hub);
  a.hub.toDriver = (id, m) => { toDrv.push(m); td(id, m); };
  a.hub.toOperators = m => { toOps.push(m); to(m); };
};
beforeAll(async () => { await migrate(sql); app = await buildApp(deps); await app.ready(); spy(app); });
beforeEach(async () => {
  await sql`truncate sessions, driver_vehicles, drivers, vehicles, operators, orders, order_events, sanctions, rejections, alerts cascade`;
  for (const m of app.fleet.list()) app.fleet.remove(m.driverId);
  await createOperator(sql, { id: 'op1', username: 'ana', password: 'secreto1', role: 'operator' });
  await createVehicle(sql, { id: 'v1', plate: 'AAA111', label: 'Auto 1' });
  await createDriver(sql, { id: 'd1', username: 'juan', password: 'secreto1', name: 'Juan' });
  await linkDriverVehicle(sql, 'd1', 'v1');
  const login = async (kind: string, username: string) =>
    (await app.inject({ method: 'POST', url: `/auth/${kind}/login`, payload: { username, password: 'secreto1' } })).json().token as string;
  op = await login('operator', 'ana'); dr = await login('driver', 'juan');
  app.fleet.connect('d1', 'v1', { driver: [], vehicle: [] }, 'Auto 1 · Juan');
  app.fleet.fix('d1', { lat: -31.43, lon: -62.08 }, NOW);
  toDrv = []; toOps = [];
});
afterAll(async () => { await sql`delete from alerts`; await app.close(); /* la base es compartida: una abierta frenaría al d1 de otros tests */ await sql.end(); });

const post = (url: string, payload?: object, token = op) =>
  app.inject({ method: 'POST', url, headers: { authorization: `Bearer ${token}` }, ...(payload && { payload }) });
const order = async () => (await post('/orders', { address: 'Mitre 100', pickup: { lat: -31.43, lon: -62.08 }, filters: [], payment: 'cash', prepaid: false, channel: 'phone' })).json().id as string;
const until = async (ok: () => Promise<boolean> | boolean) => { for (let i = 0; i < 100 && !await ok(); i++) await new Promise(r => setTimeout(r, 10)); expect(await ok()).toBe(true); };

describe('alarma silenciosa', () => {
  it('avisa a la central con hora real y posición; repetida, sigue siendo una', async () => {
    await app.dispatcher.alert('d1', 90); await app.dispatcher.alert('d1', 95);
    const open = await openAlerts(sql);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ driverId: 'd1', label: 'Auto 1 · Juan', at: new Date(NOW.getTime() - 90_000), pos: { lat: -31.43, lon: -62.08 }, ackedAt: null });
    expect(toDrv[0]).toEqual({ t: 'alert', active: true });
    expect(toOps).toContainEqual({ t: 'alert', alert: open[0] });
    expect(app.fleet.get('d1')!.alert).toBe(true);
  });

  it('calla la oferta que estaba sonando, sin contarle un rechazo, y no recibe más', async () => {
    const id = await order();
    await until(async () => (await getOrder(sql, id))!.status === 'offered');
    await app.dispatcher.alert('d1', 0);
    expect(await getOrder(sql, id)).toMatchObject({ status: 'manual', driverId: null });
    expect(toDrv).toContainEqual({ t: 'offer_closed', orderId: id, reason: 'timeout' });
    expect(await sql`select 1 from rejections`).toHaveLength(0);
    expect((await post(`/orders/${id}/assign`, { driverId: 'd1' })).statusCode).toBe(409);
    toDrv = [];
    const id2 = await order();
    await until(async () => (await getOrder(sql, id2))!.status === 'manual');
    expect(toDrv.filter(m => m.t === 'offer')).toEqual([]);
  });

  it('se atiende, después se cierra con nota, y el móvil vuelve a recibir ofertas', async () => {
    await app.dispatcher.alert('d1', 0);
    const { id } = (await openAlerts(sql))[0]!;
    expect((await post(`/alerts/${id}/close`, { note: 'ok' })).json()).toEqual({ error: 'alert_not_closable' });
    expect((await post(`/alerts/${id}/ack`)).json()).toMatchObject({ ackedBy: 'ana', ackedAt: NOW.toISOString() });
    expect((await post(`/alerts/${id}/ack`)).statusCode).toBe(409);
    expect((await post(`/alerts/${id}/close`, { note: '  ' })).statusCode).toBe(400);
    expect(app.fleet.get('d1')!.alert).toBe(true);
    expect((await post(`/alerts/${id}/close`, { note: ' Falsa alarma ' })).json()).toMatchObject({ closedBy: 'ana', note: 'Falsa alarma' });
    expect(app.fleet.get('d1')!.alert).toBe(false);
    expect(toDrv.at(-1)).toEqual({ t: 'alert', active: false });
    expect(await openAlerts(sql)).toEqual([]);
    await app.dispatcher.alert('d1', 0); // una nueva después de cerrar la anterior
    expect(await openAlerts(sql)).toHaveLength(1);
  });

  it('un chofer no puede atender ni cerrar, y una inexistente da 404', async () => {
    await app.dispatcher.alert('d1', 0);
    const { id } = (await openAlerts(sql))[0]!;
    expect((await post(`/alerts/${id}/ack`, undefined, dr)).statusCode).toBe(403);
    expect((await post(`/alerts/${id}/close`, { note: 'x' }, dr)).statusCode).toBe(403);
    expect((await post('/alerts/nope/ack')).statusCode).toBe(404);
    expect((await post('/alerts/nope/close', { note: 'x' })).statusCode).toBe(404);
  });

  it('llega por la conexión del chofer y sobrevive a un reinicio del servidor', async () => {
    const ws = await app.injectWS(`/ws?token=${dr}`);
    ws.send(JSON.stringify({ t: 'alert', agoSec: 3 }));
    await until(async () => (await openAlerts(sql)).length === 1);
    ws.close();
    const app2 = await buildApp(deps);
    try {
      await app2.ready();
      const collect = async (token: string) => {
        const msgs: any[] = [];
        await app2.injectWS(`/ws?token=${token}`, {}, { onInit: w => { w.on('message', (d: unknown) => msgs.push(JSON.parse(String(d)))); } });
        return msgs;
      };
      const d = await collect(dr);
      await until(() => d.some(m => m.t === 'alert' && m.active));
      expect(app2.fleet.get('d1')!.alert).toBe(true);
      const o = await collect(op);
      await until(() => o.some(m => m.t === 'snapshot' && m.alerts.length === 1 && m.moviles[0].alert));
    } finally { await app2.close(); }
  });
});
