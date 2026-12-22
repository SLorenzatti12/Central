import { buildApp } from './app.js';
import { createDb } from './db.js';
import { createOsrmEta } from './eta.js';
import { migrate } from './migrate.js';
import { startTick } from './tick.js';

const sql = createDb(process.env.DATABASE_URL ?? 'postgres://remiseria:remiseria@localhost:5432/remiseria');
await migrate(sql);
const app = await buildApp({
  sql,
  eta: createOsrmEta(process.env.OSRM_URL ?? 'http://localhost:5000'),
  audioDir: process.env.AUDIO_DIR ?? './data/audio',
});
const stopTick = startTick(app.dispatcher);
app.addHook('onClose', async () => stopTick());
await app.listen({ host: '0.0.0.0', port: Number(process.env.PORT ?? 3000) });
