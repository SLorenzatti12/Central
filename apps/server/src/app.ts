import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import type { Sql } from './db.js';
import type { EtaProvider } from './eta.js';
import type { DispatchConfig } from '@central/core';
import { authRoutes } from './routes/auth.js';
import { adminRoutes } from './routes/admin.js';
import { orderRoutes } from './routes/orders.js';
import { clientRoutes } from './routes/clients.js';
import { sanctionRoutes } from './routes/sanctions.js';
import { messageRoutes } from './routes/messages.js';
import { shiftRoutes } from './routes/shift.js';
import { alertRoutes } from './routes/alerts.js';
import { driverRoutes } from './routes/driver.js';
import { getConfig } from './repos/config.js';
import { saveQueue } from './repos/queue.js';
import websocket from '@fastify/websocket';
import { Fleet } from './fleet.js';
import { Hub } from './hub.js';
import { Dispatcher } from './dispatcher.js';

export interface AppDeps {
  sql: Sql; eta: EtaProvider; now?: () => Date; audioDir: string; fetchImpl?: typeof fetch;
  config?: { current: DispatchConfig };
  logger?: { stream: { write(line: string): void } };
}

/** La ruta sin sus valores: la URL lleva tokens, teléfonos y direcciones, que no van a los logs. */
const req = (r: FastifyRequest) => ({ method: r.method, route: r.routeOptions?.url ?? 'desconocida', remoteAddress: r.ip });

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  // Al cerrar no se espera a las conexiones abiertas: un reinicio por falla tiene que ser rápido.
  const app = Fastify({ forceCloseConnections: true, ajv: { customOptions: { coerceTypes: false } }, logger: (deps.logger || (process.env.NODE_ENV !== 'test' && !process.env.VITEST)) && { ...deps.logger, serializers: { req } } });
  // El 404 de Fastify también escribe la URL entera.
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: 'not_found' }));
  // Config en memoria: PUT /admin/config la refresca; los demás módulos leen app.getConfig() (sync).
  const config = { current: await getConfig(deps.sql) };
  app.decorate('deps', { ...deps, config });
  app.decorate('getConfig', () => config.current);
  app.decorateRequest('auth', null);
  // La fila se guarda en cada cambio, en orden; si la base falla, el próximo cambio la guarda entera.
  let saving = Promise.resolve();
  const fleet = new Fleet(() => app.getConfig(), q => { saving = saving.then(() => saveQueue(deps.sql, q)).catch(e => app.log.error(e, 'no se pudo guardar la fila')); });
  app.decorate('fleet', fleet);
  const hub = new Hub(app, fleet);
  app.decorate('hub', hub);
  const dispatcher = new Dispatcher({ sql: deps.sql, fleet, hub, eta: deps.eta, now: () => deps.now?.() ?? new Date() });
  app.decorate('dispatcher', dispatcher);
  hub.onDriverMsg(async (driverId, m) => {
    if (m.t === 'offer_reply') await dispatcher.reply(driverId, m.orderId, m.accept);
    else if (m.t === 'trip') await dispatcher.trip(driverId, m.orderId, m.step);
    else if (m.t === 'alert') await dispatcher.alert(driverId, m.agoSec);
  });
  await app.register(websocket);
  await app.register(app.hub.routes.bind(app.hub));
  // Registro de módulos de rutas: agregar los siguientes acá.
  await app.register(authRoutes);
  await app.register(adminRoutes);
  await app.register(orderRoutes);
  await app.register(clientRoutes);
  await app.register(sanctionRoutes);
  await app.register(messageRoutes);
  await app.register(shiftRoutes);
  await app.register(driverRoutes);
  await app.register(alertRoutes);
  return app;
}
