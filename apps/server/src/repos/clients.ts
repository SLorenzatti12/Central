import type { Sql } from '../db.js';

export async function getClientNote(sql: Sql, phone: string): Promise<string | null> {
  const [r] = await sql`select note from client_notes where phone = ${phone}`;
  return r ? r.note : null;
}

/** Guarda la nota del cliente; una nota vacía la borra. */
export async function setClientNote(sql: Sql, phone: string, note: string, now: Date, by: string): Promise<string | null> {
  if (!note) { await sql`delete from client_notes where phone = ${phone}`; return null; }
  await sql`insert into client_notes (phone, note, updated_at, updated_by) values (${phone}, ${note}, ${now}, ${by})
    on conflict (phone) do update set note = excluded.note, updated_at = excluded.updated_at, updated_by = excluded.updated_by`;
  return note;
}
