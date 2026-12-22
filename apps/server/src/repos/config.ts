import { DEFAULT_CONFIG, type DispatchConfig } from '@central/core';
import type { Sql } from '../db.js';

export async function getConfig(sql: Sql): Promise<DispatchConfig> {
  const rows = await sql`select key, value from config`;
  const cfg: Record<string, unknown> = { ...DEFAULT_CONFIG };
  for (const r of rows) if (r.key in DEFAULT_CONFIG) cfg[r.key] = r.value;
  return cfg as unknown as DispatchConfig;
}

export async function saveConfig(sql: Sql, partial: Partial<DispatchConfig>): Promise<void> {
  await sql.begin(async tx => {
    for (const [k, v] of Object.entries(partial)) {
      if (!(k in DEFAULT_CONFIG) || v === undefined) continue;
      await tx`insert into config (key, value) values (${k}, ${tx.json(v as never)})
        on conflict (key) do update set value = excluded.value`;
    }
  });
}
