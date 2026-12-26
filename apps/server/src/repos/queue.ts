import type { QueueEntry } from '@central/core';
import type { Sql } from '../db.js';

export async function saveQueue(sql: Sql, q: QueueEntry[]): Promise<void> {
  const entries = sql.json(q.map(e => ({ driverId: e.driverId, since: e.since.toISOString() })));
  await sql`insert into live_queue (entries) values (${entries}) on conflict (one) do update set entries = excluded.entries`;
}

export async function loadQueue(sql: Sql): Promise<QueueEntry[]> {
  const [r] = await sql<{ entries: { driverId: string; since: string }[] }[]>`select entries from live_queue`;
  return (r?.entries ?? []).map(e => ({ driverId: e.driverId, since: new Date(e.since) }));
}
