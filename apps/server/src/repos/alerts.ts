import { randomUUID } from 'node:crypto';
import type { Alert, LatLon } from '@central/core';
import type { Sql } from '../db.js';

const toAlert = (r: Record<string, any>): Alert => ({
  id: r.id, driverId: r.driver_id, label: r.label, at: r.at, pos: r.lat === null ? null : { lat: r.lat, lon: r.lon },
  ackedAt: r.acked_at, ackedBy: r.acked_by, closedAt: r.closed_at, closedBy: r.closed_by, note: r.note,
});

export async function openAlerts(sql: Sql): Promise<Alert[]> {
  return (await sql`select * from alerts where closed_at is null order by at`).map(toAlert);
}

/** Una sola abierta por chofer: el aviso repetido devuelve la que ya estaba. */
export async function raiseAlert(sql: Sql, a: { driverId: string; label: string; at: Date; pos: LatLon | null }): Promise<Alert> {
  const [r] = await sql`insert into alerts (id, driver_id, label, at, lat, lon)
    values (${randomUUID()}, ${a.driverId}, ${a.label}, ${a.at}, ${a.pos?.lat ?? null}, ${a.pos?.lon ?? null})
    on conflict (driver_id) where closed_at is null do update set driver_id = excluded.driver_id returning *`;
  return toAlert(r!);
}

/** null si no existe o ya estaba atendida. */
export async function ackAlert(sql: Sql, id: string, by: string | null, now: Date): Promise<Alert | null> {
  const [r] = await sql`update alerts set acked_at = ${now}, acked_by = ${by} where id = ${id} and acked_at is null returning *`;
  return r ? toAlert(r) : null;
}

/** null si no existe, si nadie la atendió todavía o si ya estaba cerrada. */
export async function closeAlert(sql: Sql, id: string, by: string | null, note: string, now: Date): Promise<Alert | null> {
  const [r] = await sql`update alerts set closed_at = ${now}, closed_by = ${by}, note = ${note}
    where id = ${id} and acked_at is not null and closed_at is null returning *`;
  return r ? toAlert(r) : null;
}
