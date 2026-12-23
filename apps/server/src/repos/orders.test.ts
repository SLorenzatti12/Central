import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Order } from '@central/core';
import { createDb } from '../db.js';
import { migrate } from '../migrate.js';
import {
  StaleOrder, activeOrders, dueScheduled, expiredOffers, getOrder, insertOrder, ordersBetween, recentAddressesByPhone, stalePending, transitionOrder,
} from './orders.js';

const sql = createDb(process.env.TEST_DATABASE_URL ?? 'postgres://remiseria:remiseria@localhost:5433/remiseria_test');
const T0 = new Date('2026-01-01T12:00:00Z');
let n = 0;
const mk = (p: Partial<Order> = {}): Order => ({
  id: `o${++n}`, status: 'pending', address: 'Calle 1', pickup: { lat: -31.4, lon: -62.08 },
  observation: null, filters: ['ac'], payment: 'cash', prepaid: false, channel: 'phone', phone: null,
  scheduledAt: null, driverId: null, offerDeadline: null, everManual: false, distanceM: null, startedAt: null, createdByName: null, priority: false, destination: null, dropoff: null, fare: null, finalFare: null, meterFare: null,
  createdAt: T0, finishedAt: null, cancelReason: null, cancelledAt: null, ...p,
});

beforeAll(async () => { await migrate(sql); await migrate(sql); });
beforeEach(async () => { await sql`truncate orders, order_events`; });
afterAll(async () => { await sql.end(); });

describe('orders repo', () => {
  it('reads priority; an order inserted without it is false', async () => {
    const o = mk({ priority: true });
    await insertOrder(sql, o, 'op1');
    expect((await getOrder(sql, o.id))!.priority).toBe(true);
    await sql`insert into orders (id, status, address, pickup_lat, pickup_lon, filters, payment, prepaid, channel, created_at, updated_at)
      values ('legacy', 'pending', 'x', -31.4, -62.08, '{}', 'cash', false, 'phone', ${T0}, ${T0})`;
    expect((await getOrder(sql, 'legacy'))!.priority).toBe(false);
  });

  it('stalePending puts priority first, then oldest', async () => {
    const older = mk({ createdAt: new Date(T0.getTime() - 2000) });
    const newerPriority = mk({ createdAt: new Date(T0.getTime() - 1000), priority: true });
    await insertOrder(sql, older, 'op1');
    await insertOrder(sql, newerPriority, 'op1');
    expect((await stalePending(sql, T0)).map(o => o.id)).toEqual([newerPriority.id, older.id]);
  });

  it('stores createdByName, distanceM and startedAt', async () => {
    const o = mk({ createdByName: 'ana' });
    await insertOrder(sql, o, 'op1');
    expect((await getOrder(sql, o.id))!.createdByName).toBe('ana');
    await transitionOrder(sql, o.id, { type: 'offer', driverId: 'd1', deadline: T0, distanceM: 1250 }, T0, 'system');
    await transitionOrder(sql, o.id, { type: 'accept', driverId: 'd1' }, T0, 'd1');
    const r = await transitionOrder(sql, o.id, { type: 'start_route' }, new Date(T0.getTime() + 5000), 'd1');
    expect(r).toMatchObject({ distanceM: 1250, startedAt: new Date(T0.getTime() + 5000) });
    expect(await getOrder(sql, o.id)).toEqual(r);
  });

  it('insert then read active', async () => {
    const o = mk({ phone: '351' });
    await insertOrder(sql, o, 'op1');
    expect(await getOrder(sql, o.id)).toEqual(o);
    expect(await activeOrders(sql, T0)).toEqual([o]);
    expect(await getOrder(sql, 'nope')).toBeNull();
    const ev = await sql`select event, actor from order_events where order_id = ${o.id}`;
    expect(ev.map(e => [e.event, e.actor])).toEqual([[{ type: 'created' }, 'op1']]);
  });

  it('transition persists order and event', async () => {
    const o = mk();
    await insertOrder(sql, o, 'op1');
    const deadline = new Date(T0.getTime() + 60_000);
    const r = await transitionOrder(sql, o.id, { type: 'offer', driverId: 'd1', deadline, distanceM: null }, T0, 'sys');
    expect(r.status).toBe('offered');
    expect(await getOrder(sql, o.id)).toEqual(r);
    expect(r.offerDeadline).toEqual(deadline);
    const ev = await sql`select event from order_events where order_id = ${o.id} order by id`;
    expect(ev).toHaveLength(2);
    expect(ev[1]!.event).toMatchObject({ type: 'offer', driverId: 'd1' });
    await transitionOrder(sql, o.id, { type: 'cancel', reason: 'x' }, T0, 'op1');
    const [c] = await sql`select cancelled_at from orders where id = ${o.id}`;
    expect(c!.cancelled_at).toEqual(T0);
    expect((await getOrder(sql, o.id))!.cancelledAt).toEqual(T0);
    await expect(transitionOrder(sql, 'nope', { type: 'finish', finalFare: null }, T0, 'x')).rejects.toBeInstanceOf(StaleOrder);
  });

  it('conditional update rejects stale status', async () => {
    const o = mk({ status: 'offered', driverId: 'd1', offerDeadline: new Date(T0.getTime() + 60_000) });
    await insertOrder(sql, o, 'op1');
    const acc = () => transitionOrder(sql, o.id, { type: 'accept', driverId: 'd1' }, T0, 'd1');
    const res = await Promise.allSettled([acc(), acc()]);
    expect(res.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    const bad = res.filter(r => r.status === 'rejected') as PromiseRejectedResult[];
    expect(bad).toHaveLength(1);
    expect(bad[0]!.reason).toBeInstanceOf(StaleOrder);
    expect((await getOrder(sql, o.id))!.status).toBe('assigned');
  });

  it('expiredOffers returns only past deadlines', async () => {
    const past = mk({ status: 'offered', driverId: 'd1', offerDeadline: new Date(T0.getTime() - 1000) });
    const future = mk({ status: 'offered', driverId: 'd2', offerDeadline: new Date(T0.getTime() + 1000) });
    await insertOrder(sql, past, 'x'); await insertOrder(sql, future, 'x');
    expect((await expiredOffers(sql, T0)).map(o => o.id)).toEqual([past.id]);
  });

  it('phone suggestions are distinct and recent first', async () => {
    const at = (m: number) => new Date(T0.getTime() + m * 60_000);
    await insertOrder(sql, mk({ phone: '1', address: 'A', createdAt: at(1) }), 'x');
    await insertOrder(sql, mk({ phone: '1', address: 'B', createdAt: at(3), pickup: { lat: 1, lon: 2 } }), 'x');
    await insertOrder(sql, mk({ phone: '1', address: 'A', createdAt: at(2) }), 'x');
    await insertOrder(sql, mk({ phone: '2', address: 'Z', createdAt: at(4) }), 'x');
    const r = await recentAddressesByPhone(sql, '1');
    expect(r.map(x => x.address)).toEqual(['B', 'A']);
    expect(r[0]!.pickup).toEqual({ lat: 1, lon: 2 });
  });

  it('ordersBetween includes finished, cancelled in range and all scheduled', async () => {
    const at = (m: number) => new Date(T0.getTime() + m * 60_000);
    const from = at(0), to = at(60);
    const fin = mk({ status: 'finished', createdAt: at(-120), finishedAt: at(10) });
    const sched = mk({ status: 'scheduled', createdAt: at(-300), scheduledAt: at(500) });
    const canc = mk({ createdAt: at(-90) });
    const old = mk({ status: 'finished', createdAt: at(-120), finishedAt: at(-30) });
    for (const o of [fin, sched, canc, old]) await insertOrder(sql, o, 'x');
    await transitionOrder(sql, canc.id, { type: 'cancel', reason: 'x' }, at(20), 'x');
    expect((await ordersBetween(sql, from, to)).map(o => o.id).sort()).toEqual([fin.id, sched.id, canc.id].sort());
  });

  it('dueScheduled respects lead time', async () => {
    const at = (m: number) => new Date(T0.getTime() + m * 60_000);
    const a = mk({ status: 'scheduled', scheduledAt: at(15) });
    const b = mk({ status: 'scheduled', scheduledAt: at(16) });
    await insertOrder(sql, a, 'x'); await insertOrder(sql, b, 'x');
    expect((await dueScheduled(sql, T0, 15)).map(o => o.id)).toEqual([a.id]);
  });
});
