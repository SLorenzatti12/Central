import { randomUUID } from 'node:crypto';
import type { Sanction } from '@central/core';
import type { Sql } from '../db.js';

export const toSanction = (r: Record<string, any>): Sanction => ({
  id: r.id, driverId: r.driver_id, from: r.from_at, until: r.until, kind: r.kind,
  reason: r.reason, createdBy: r.created_by, liftedAt: r.lifted_at,
});

/** Sanciones vigentes: no levantadas y todavía sin vencer. */
export async function activeSanctions(sql: Sql, now: Date): Promise<Sanction[]> {
  const rows = await sql`select * from sanctions where lifted_at is null and until > ${now} order by from_at`;
  return rows.map(toSanction);
}

export async function insertSanction(sql: Sql, s: Omit<Sanction, 'id'>): Promise<Sanction> {
  const [r] = await sql`insert into sanctions (id, driver_id, from_at, until, kind, reason, created_by, lifted_at)
    values (${randomUUID()}, ${s.driverId}, ${s.from}, ${s.until}, ${s.kind}, ${s.reason}, ${s.createdBy}, ${s.liftedAt})
    returning *`;
  return toSanction(r!);
}

/** Levanta una sanción vigente; null si no existe o ya estaba levantada. */
export async function liftSanction(sql: Sql, id: string, now: Date): Promise<Sanction | null> {
  const [r] = await sql`update sanctions set lifted_at = ${now} where id = ${id} and lifted_at is null returning *`;
  return r ? toSanction(r) : null;
}

export async function recordRejection(sql: Sql, driverId: string, orderId: string, at: Date): Promise<void> {
  await sql`insert into rejections (driver_id, order_id, at) values (${driverId}, ${orderId}, ${at})`;
}

export async function rejectionsSince(sql: Sql, driverId: string, since: Date): Promise<Date[]> {
  const rows = await sql`select at from rejections where driver_id = ${driverId} and at >= ${since} order by at`;
  return rows.map(r => r.at as Date);
}

export async function lastAutoSanctionFrom(sql: Sql, driverId: string): Promise<Date | null> {
  const [r] = await sql`select max(from_at) as m from sanctions where driver_id = ${driverId} and kind = 'auto'`;
  return (r?.m as Date | null) ?? null;
}
