import { readdir, readFile } from 'node:fs/promises';
import type { Sql } from './db.js';

const DIR = new URL('./migrations/', import.meta.url);

// Idempotente; el advisory lock serializa llamadas concurrentes.
export async function migrate(sql: Sql): Promise<void> {
  const files = (await readdir(DIR)).filter(f => f.endsWith('.sql')).sort();
  await sql.begin(async tx => {
    await tx`select pg_advisory_xact_lock(727001)`;
    await tx`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
    const done = new Set((await tx`select name from schema_migrations`).map(r => r.name as string));
    for (const f of files) {
      if (done.has(f)) continue;
      await tx.unsafe(await readFile(new URL(f, DIR), 'utf8'));
      await tx`insert into schema_migrations (name) values (${f})`;
    }
  });
}
