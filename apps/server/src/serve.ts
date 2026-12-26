import { setTimeout as sleep } from 'node:timers/promises';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.js';
import { createDb, type Sql } from './db.js';
import type { EtaProvider } from './eta.js';
import { migrate } from './migrate.js';
import { startTick } from './tick.js';

export interface ServeOpts {
  url: string; port: number; host?: string; eta: EtaProvider; audioDir: string; now?: () => Date;
  pingMs?: number; dbDeadMs?: number; retryMs?: number; tickMs?: number;
}

/**
 * Atiende mientras la base conteste. Si deja de contestar se baja, espera y vuelve a arrancar limpio:
 * hay un solo camino de recuperación, el mismo que tras un reinicio. `done` rechaza si el error no es de la base.
 */
export function serve(o: ServeOpts): { done: Promise<void>; stop(): Promise<void>; app(): FastifyInstance | null } {
  const { pingMs = 10_000, dbDeadMs = 5000, retryMs = 1000 } = o;
  let app: FastifyInstance | null = null;
  let stopped = false;

  const answers = (sql: Sql): Promise<boolean> =>
    Promise.race([sql`select 1`.then(() => true, () => false), sleep(dbDeadMs, false, { ref: false })]);

  /** Vuelve cuando la base estuvo dbDeadMs sin contestar, o al parar. */
  const whileHealthy = async (sql: Sql): Promise<void> => {
    let ok = Date.now();
    while (!stopped && Date.now() - ok < dbDeadMs) {
      if (await answers(sql)) ok = Date.now();
      await sleep(Math.min(retryMs, dbDeadMs / 5));
    }
  };

  const run = async (sql: Sql): Promise<void> => {
    let a: FastifyInstance | undefined;
    let stopTick = () => {};
    let ping: ReturnType<typeof setInterval> | undefined;
    const sick = whileHealthy(sql); // también vigila el arranque: la base puede colgarse en el medio
    const boot = (async () => {
      await migrate(sql);
      a = await buildApp({ sql, eta: o.eta, audioDir: o.audioDir, now: o.now });
      await a.dispatcher.resume();
      await a.listen({ host: o.host ?? '0.0.0.0', port: o.port });
      return a;
    })();
    try {
      const up = await Promise.race([boot, sick]);
      if (!up) return;
      app = up;
      stopTick = startTick(up.dispatcher, o.tickMs);
      ping = setInterval(() => up.hub.ping(), pingMs);
      await sick;
    } finally {
      app = null; stopTick(); clearInterval(ping);
      // Sin despedida: un teléfono sin señal nunca la contestaría y demoraría el reinicio.
      for (const c of a?.websocketServer.clients ?? []) c.terminate();
      await sql.end({ timeout: 0 });
      await boot.catch(() => {});
      await a?.close();
    }
  };

  const done = (async () => {
    while (!stopped) {
      const sql = createDb(o.url);
      try {
        if (await answers(sql)) {
          await run(sql).catch(async e => {
            const probe = createDb(o.url);
            const fatal = await answers(probe); // con la base viva, el error es nuestro (puerto ocupado, migración rota)
            await probe.end({ timeout: 0 });
            if (fatal) throw e;
          });
          if (!stopped) console.warn('[serve] la base no contesta: se reinicia cuando vuelva');
        }
      } finally { await sql.end({ timeout: 0 }); }
      if (!stopped) await sleep(retryMs);
    }
  })();

  return { done, app: () => app, stop: async () => { stopped = true; await done.catch(() => {}); } };
}
