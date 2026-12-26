import { createOsrmEta } from './eta.js';
import { serve } from './serve.js';

await serve({
  url: process.env.DATABASE_URL ?? 'postgres://remiseria:remiseria@localhost:5432/remiseria',
  eta: createOsrmEta(process.env.OSRM_URL ?? 'http://localhost:5000'),
  audioDir: process.env.AUDIO_DIR ?? './data/audio',
  port: Number(process.env.PORT ?? 3000),
}).done;
