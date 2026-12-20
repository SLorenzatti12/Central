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
