import { afterAll, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { createDb } from './db.js';
import { migrate } from './migrate.js';

const sql = createDb(process.env.TEST_DATABASE_URL ?? 'postgres://remiseria:remiseria@localhost:5433/remiseria_test');
afterAll(() => sql.end());

it('los logs no llevan tokens, teléfonos ni direcciones', async () => {
  await migrate(sql);
  let out = '';
  const app = await buildApp({ sql, eta: { etas: async () => ({ etaSec: new Map(), degraded: false }) }, audioDir: '/tmp', logger: { stream: { write: l => { out += l; } } } });
  try {
    for (const url of ['/ws?token=SECRETO', '/suggest/phone/SECRETO', '/geocode?q=SECRETO', '/no-existe/SECRETO']) await app.inject({ url });
  } finally { await app.close(); }
  expect(out).toContain('/suggest/phone/:phone');
  expect(out).not.toContain('SECRETO');
});
