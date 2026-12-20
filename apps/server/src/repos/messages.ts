import type { MessageView } from '@central/core';
import type { Sql } from '../db.js';

export interface MessageRow { id: string; from: string; to: string; text: string | null; audioFile: string | null; audioType: string | null; at: Date }

const toRow = (r: Record<string, any>): MessageRow => ({
  id: r.id, from: r.from_id, to: r.to_id, text: r.text, audioFile: r.audio_path, audioType: r.audio_type, at: r.at,
});

export const toView = (m: MessageRow): MessageView => ({
  id: m.id, from: m.from, to: m.to, text: m.text, audioUrl: m.audioFile ? `/audio/${m.id}` : null, at: m.at.toISOString(),
});

export async function insertMessage(sql: Sql, m: MessageRow): Promise<void> {
  await sql`insert into messages (id, from_id, to_id, text, audio_path, audio_type, at)
    values (${m.id}, ${m.from}, ${m.to}, ${m.text}, ${m.audioFile}, ${m.audioType}, ${m.at})`;
}

export async function getMessage(sql: Sql, id: string): Promise<MessageRow | null> {
  const [r] = await sql`select * from messages where id = ${id}`;
  return r ? toRow(r) : null;
}

/** Historial desde `since`; con driverId sólo lo que ese chofer ve (para él, para todos, o enviado por él). */
export async function messagesSince(sql: Sql, since: Date, driverId: string | null): Promise<MessageRow[]> {
  const rows = driverId === null
    ? await sql`select * from messages where at > ${since} order by at`
    : await sql`select * from messages where at > ${since} and (to_id in (${driverId}, 'all') or from_id = ${driverId}) order by at`;
  return rows.map(toRow);
}
