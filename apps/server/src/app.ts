import Fastify, { type FastifyInstance } from 'fastify';
import type { Sql } from './db.js';
import type { EtaProvider } from './eta.js';
import type { DispatchConfig } from '@central/core';
import { authRoutes } from './routes/auth.js';
import { adminRoutes } from './routes/admin.js';
import { getConfig } from './repos/config.js';
import websocket from '@fastify/websocket';
import { Fleet } from './fleet.js';
import { Hub } from './hub.js';

export interface AppDeps {
  sql: Sql; eta: EtaProvider; now?: () => Date; audioDir: string; fetchImpl?: typeof fetch;
  config?: { current: DispatchConfig };
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({ ajv: { customOptions: { coerceTypes: false } }, logger: process.env.NODE_ENV !== 'test' && !process.env.VITEST });
  // Config en memoria: PUT /admin/config la refresca; los demás módulos leen app.getConfig() (sync).
  const config = { current: await getConfig(deps.sql) };
  app.decorate('deps', { ...deps, config });
  app.decorate('getConfig', () => config.current);
  app.decorateRequest('auth', null);
  const fleet = new Fleet(() => app.getConfig());
  app.decorate('fleet', fleet);
  app.decorate('hub', new Hub(app, fleet));
  await app.register(websocket);
  await app.register(app.hub.routes.bind(app.hub));
  // Registro de módulos de rutas: agregar los siguientes acá.
  await app.register(authRoutes);
  await app.register(adminRoutes);
  return app;
}
