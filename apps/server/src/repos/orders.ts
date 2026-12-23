import { InvalidTransition, applyEvent } from '@central/core';
import type { LatLon, Order, OrderEvent } from '@central/core';
import type { Sql } from '../db.js';

export class StaleOrder extends Error {
  constructor(id: string, cause?: unknown) {
    super(`Pedido ${id} cambió de estado o no existe`, { cause });
    this.name = 'StaleOrder';
  }
}

// Fila SQL (snake_case) -> Order del core.
function toOrder(r: Record<string, any>): Order {
  return {
    id: r.id, status: r.status, address: r.address, pickup: { lat: r.pickup_lat, lon: r.pickup_lon },
    observation: r.observation, filters: r.filters, payment: r.payment, prepaid: r.prepaid,
    channel: r.channel, phone: r.phone, scheduledAt: r.scheduled_at, driverId: r.driver_id,
    offerDeadline: r.offer_deadline, everManual: r.ever_manual, distanceM: r.distance_m, startedAt: r.started_at, createdByName: r.created_by_name, priority: r.priority,
    destination: r.destination, dropoff: r.dropoff_lat === null ? null : { lat: r.dropoff_lat, lon: r.dropoff_lon }, fare: r.fare, finalFare: r.final_fare, meterFare: r.meter_fare, createdAt: r.created_at,
    finishedAt: r.finished_at, cancelReason: r.cancel_reason, cancelledAt: r.cancelled_at,
  };
}

export async function insertOrder(sql: Sql, o: Order, actor: string): Promise<void> {
  await sql.begin(async tx => {
    await tx`insert into orders (id, status, address, pickup_lat, pickup_lon, observation, filters, payment, prepaid,
        channel, phone, scheduled_at, driver_id, offer_deadline, ever_manual, created_at, finished_at, cancel_reason, created_by_name, priority,
        destination, dropoff_lat, dropoff_lon, fare, updated_at)
      values (${o.id}, ${o.status}, ${o.address}, ${o.pickup.lat}, ${o.pickup.lon}, ${o.observation}, ${o.filters},
        ${o.payment}, ${o.prepaid}, ${o.channel}, ${o.phone}, ${o.scheduledAt}, ${o.driverId}, ${o.offerDeadline},
        ${o.everManual}, ${o.createdAt}, ${o.finishedAt}, ${o.cancelReason}, ${o.createdByName}, ${o.priority},
        ${o.destination}, ${o.dropoff?.lat ?? null}, ${o.dropoff?.lon ?? null}, ${o.fare}, ${o.createdAt})`;
    await tx`insert into order_events (order_id, at, event, actor)
      values (${o.id}, ${o.createdAt}, ${tx.json({ type: 'created' })}, ${actor})`;
  });
}

export async function getOrder(sql: Sql, id: string): Promise<Order | null> {
  const [r] = await sql`select * from orders where id = ${id}`;
  return r ? toOrder(r) : null;
}

export async function orderEvents(sql: Sql, id: string): Promise<{ at: Date; event: OrderEvent; actor: string }[]> {
  const rows = await sql`select at, event, actor from order_events where order_id = ${id} order by at, id`;
  return rows.map(r => ({ at: r.at, event: r.event, actor: r.actor }));
}

export async function transitionOrder(sql: Sql, id: string, ev: OrderEvent, now: Date, actor: string): Promise<Order> {
  return sql.begin(async tx => {
    const [cur] = await tx`select * from orders where id = ${id} for update`;
    if (!cur) throw new StaleOrder(id);
    const prev = toOrder(cur);
    let next: Order;
    try { next = applyEvent(prev, ev, now); } catch (e) {
      throw e instanceof InvalidTransition ? new StaleOrder(id, e) : e;
    }
    const upd = await tx`update orders set status = ${next.status}, driver_id = ${next.driverId},
        offer_deadline = ${next.offerDeadline}, ever_manual = ${next.everManual}, finished_at = ${next.finishedAt},
        cancel_reason = ${next.cancelReason}, distance_m = ${next.distanceM}, started_at = ${next.startedAt}, final_fare = ${next.finalFare}, scheduled_at = ${next.scheduledAt}, updated_at = ${now},
        cancelled_at = case when ${next.status} = 'cancelled' then ${now}::timestamptz else cancelled_at end
      where id = ${id} and status = ${prev.status}`;
    if (upd.count === 0) throw new StaleOrder(id);
    await tx`insert into order_events (order_id, at, event, actor)
      values (${id}, ${now}, ${tx.json(JSON.parse(JSON.stringify(ev)))}, ${actor})`;
    return next;
  });
}

const TERMINAL = ['finished', 'cancelled'];

export async function activeOrders(sql: Sql, now: Date): Promise<Order[]> {
  const since = new Date(now.getTime() - 12 * 3600_000);
  const rows = await sql`select * from orders
    where status not in ${sql(TERMINAL)} or coalesce(finished_at, cancelled_at, updated_at) >= ${since}
    order by created_at`;
  return rows.map(toOrder);
}

export async function expiredOffers(sql: Sql, now: Date): Promise<Order[]> {
  const rows = await sql`select * from orders where status = 'offered' and offer_deadline < ${now} order by offer_deadline`;
  return rows.map(toOrder);
}

/** Pendientes sin movimiento desde `before`: nadie se está ocupando de ellos. */
export async function stalePending(sql: Sql, before: Date): Promise<Order[]> {
  const rows = await sql`select * from orders where status = 'pending' and updated_at < ${before} order by priority desc, updated_at`;
  return rows.map(toOrder);
}

/** Oferta vigente de un chofer (para reanudarla tras un reinicio del servidor). */
export async function offeredTo(sql: Sql, driverId: string, now: Date): Promise<Order | null> {
  const [r] = await sql`select * from orders where status = 'offered' and driver_id = ${driverId} and offer_deadline > ${now}
    order by offer_deadline desc limit 1`;
  return r ? toOrder(r) : null;
}

/** Viaje en curso de un chofer (para reanudarlo tras un reinicio del servidor). */
export async function tripOf(sql: Sql, driverId: string): Promise<Order | null> {
  const [r] = await sql`select * from orders where driver_id = ${driverId} and status in ('assigned', 'en_route', 'on_board')
    order by updated_at desc limit 1`;
  return r ? toOrder(r) : null;
}

/** Lo que marcó la tickera, cargado por el chofer de ese viaje ya terminado. `null` si el viaje no es suyo o no terminó. */
export async function setMeterFare(sql: Sql, id: string, driverId: string, amount: number): Promise<Order | null> {
  const [r] = await sql`update orders set meter_fare = ${amount}
    where id = ${id} and driver_id = ${driverId} and status = 'finished' returning *`;
  return r ? toOrder(r) : null;
}

export async function dueScheduled(sql: Sql, now: Date, leadMin: number): Promise<Order[]> {
  const limit = new Date(now.getTime() + leadMin * 60_000);
  const rows = await sql`select * from orders where status = 'scheduled' and scheduled_at <= ${limit} order by scheduled_at`;
  return rows.map(toOrder);
}

export async function ordersBetween(sql: Sql, from: Date, to: Date): Promise<Order[]> {
  const rows = await sql`select * from orders where (created_at >= ${from} and created_at < ${to})
      or (finished_at >= ${from} and finished_at < ${to})
      or (cancelled_at >= ${from} and cancelled_at < ${to})
      or status = 'scheduled'
    order by created_at`;
  return rows.map(toOrder);
}

export async function recentAddressesByPhone(sql: Sql, phone: string, limit = 5): Promise<{ address: string; pickup: LatLon }[]> {
  const rows = await sql`select address, pickup_lat, pickup_lon from (
      select distinct on (address) address, pickup_lat, pickup_lon, created_at from orders
      where phone = ${phone} order by address, created_at desc) t
    order by created_at desc limit ${limit}`;
  return rows.map(r => ({ address: r.address, pickup: { lat: r.pickup_lat, lon: r.pickup_lon } }));
}
