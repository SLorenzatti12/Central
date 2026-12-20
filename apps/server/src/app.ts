import Fastify, { type FastifyInstance } from 'fastify';
import type { Sql } from './db.js';
import type { EtaProvider } from './eta.js';
import { authRoutes } from './routes/auth.js';

export interface AppDeps {
  sql: Sql; eta: EtaProvider; now?: () => Date; audioDir: string; fetchImpl?: typeof fetch;
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test' && !process.env.VITEST });
  app.decorate('deps', deps);
  app.decorateRequest('auth', null);
  // Registro de módulos de rutas: agregar los siguientes acá.
  await app.register(authRoutes);
  return app;
}
