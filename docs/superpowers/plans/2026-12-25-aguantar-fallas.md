# Que el sistema aguante fallas — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que un corte de internet, del servidor, de la base o de las rutas no pierda pedidos, se vea enseguida y se recupere solo.

**Architecture:** Un solo camino de recuperación: `serve()` atiende mientras la base conteste; si no, se baja y vuelve a arrancar limpio en el mismo proceso. Al arrancar, `Dispatcher.resume()` recupera la fila y espera 15 s antes de ofrecer. Los clientes detectan la conexión muerta por falta de señal de vida.

**Tech Stack:** Fastify 5, `postgres`, `@fastify/websocket`, React 18, Expo SDK 58, Vitest 2. Sin dependencias nuevas.

**Spec:** `docs/superpowers/specs/2026-12-25-aguantar-fallas-design.md`

## Global Constraints
- Señal de vida cada 10 s; el cliente corta a los 25 s sin recibir nada.
- Límite por pedido HTTP: 10 s; audios 30 s. Pasado el límite cuenta como sin conexión.
- Base sin contestar 5 s: el servidor se baja y reintenta. Espera de arranque: 15 s. Fila: quien no vuelve en 2 minutos, sale.
- Una oferta vencida cuenta como rechazo sólo si el teléfono la recibió. "Rechazar" cuenta siempre.
- Cartel fijo, sin sonido ni parpadeo. Textos en español.
- SQL sólo en `repos/`. Migración nueva 010; no se toca ninguna anterior. La consola importa `@central/core` sólo con `import type`.
- Los tiempos de negocio (15 s, 2 min) usan el reloj del dispatcher (`now()`); los técnicos (5 s, 10 s) van por parámetro con esos valores por defecto.

## Review Focus
1. Un pedido que el servidor rechaza siempre con 500 no debe trabar a los que están detrás en la computadora → Task 5.
2. Clientes muertos conectados al reiniciar: bajarse no puede esperar su despedida (30 s) → Task 3.
3. Puerto ocupado o migración rota con la base viva: es un error fatal, no un reintento eterno → Task 3.
4. El chofer aceptó y la base falló justo ahí: no queda esperando para siempre ni suma rechazo → Task 2.
5. Un chofer de la fila guardada que todavía no volvió no debe aparecer en la consola ni recibir ofertas → Task 1.

---

### Task 1: Fila guardada y espera de arranque

**Files:** Create `apps/server/src/migrations/010_fila.sql`, `apps/server/src/repos/queue.ts`. Modify `fleet.ts`, `dispatcher.ts`, `hub.ts`, `app.ts`. Test `fleet.test.ts`, `dispatcher.test.ts`, `hub.test.ts`.

**Interfaces — Produces:**
- `loadQueue(sql): Promise<QueueEntry[]>`, `saveQueue(sql, q: QueueEntry[]): Promise<void>` (una sola fila con `entries jsonb`).
- `new Fleet(getCfg, onQueue?: (q: QueueEntry[]) => void)`; `restoreQueue(q)`, `dropMissing()`; `queue()` devuelve sólo a los que tienen móvil.
- `Dispatcher.resume(): Promise<void>`: carga la fila y retiene ofertas 15 s. Sin llamarlo, nada cambia (los tests existentes no lo llaman).

- [ ] Tests que fallan: la fila guardada vuelve en el mismo orden aunque reconecten al revés, y no muestra a quien no volvió; a los 2 minutos salen los ausentes; un pedido durante la espera queda `pending` y al terminar se ofrece, primero el de prioridad y después el más viejo; un `pending` anterior al corte se ofrece en vez de ir a manual.
- [ ] Implementar. `doDispatch` no hace nada mientras se espera; el primer tick después de la espera despacha los pendientes; los pendientes sin movimiento pasan a manual recién 60 s después de la espera.
- [ ] Tests del servidor en verde. Commit.

### Task 2: Viaje en curso y rechazos justos

**Files:** Modify `hub.ts`, `dispatcher.ts`. Test `hub.test.ts`, `dispatcher.test.ts`.

**Interfaces — Produces:** `Hub.delivered: Map<driverId, orderId>`: la última oferta que el teléfono confirmó (ping de WebSocket con el id del pedido; el pong lo anota).

- [ ] Tests que fallan: "libre" con viaje asignado deja al móvil ocupado y le reenvía `trip_state`; vencida sin confirmar = 0 rechazos y pedido en manual; vencida confirmada = 1; si procesar un mensaje da error, se corta esa conexión y se olvida la confirmación.
- [ ] Implementar. Una oferta reanudada tras un reinicio se manda sin ping: no cuenta.
- [ ] Ajustar los tests que cuentan vencimientos: marcan `delivered` primero. Commit.

### Task 3: Servidor que se levanta solo

**Files:** Create `apps/server/src/serve.ts`, `apps/server/src/serve.test.ts`, `apps/server/src/faultProxy.ts` (sólo para pruebas). Modify `main.ts`, `app.ts` (`forceCloseConnections: true`), `hub.ts` (`ping()`), `packages/core/src/protocol.ts` (`{ t: 'ping' }` en `ToDriver` y `ToOperator`), `docker-compose.yml`.

**Interfaces — Produces:**
- `serve(o: { url: string; port: number; host?: string; eta: EtaProvider; audioDir: string; now?: () => Date; pingMs?: number; dbDeadMs?: number; retryMs?: number; tickMs?: number }): { done: Promise<void>; stop(): Promise<void>; app(): FastifyInstance | null }`. `done` rechaza ante un error fatal.
- `faultProxy(port: number, target: number): Promise<{ port: number; mode(m: 'ok' | 'cut' | 'hang'): void; close(): void }>`. `hang` deja mudas para siempre a las conexiones existentes, aunque después vuelva a `ok`.

- [ ] Tests que fallan (con el proxy delante de la base de tests): arranca con la base cortada y atiende cuando vuelve; base cortada más de `dbDeadMs`: el cliente se desconecta y después vuelve a poder cargar; base colgada: igual; con un cliente que no contesta el cierre, vuelve en menos de 5 s; puerto ocupado: `done` rechaza.
- [ ] Implementar. Para bajarse: cortar los WebSocket con `terminate()`, `sql.end({ timeout: 0 })`, `app.close()`.
- [ ] Commit.

### Task 4: Clientes que se dan cuenta — consola y app

**Files:** Modify `apps/console/src/useLive.ts`, `api.ts`; `apps/driver/src/conn.ts`, `api.ts`. Tests al lado de cada uno.

**Interfaces — Produces:** `useLive()` suma `since: number | null` (ms de la última señal recibida al caer; `null` en línea).

- [ ] Tests que fallan: 25 s sin mensajes → `offline` y reconecta; un `ping` a los 20 s lo evita; lo mismo en `Conn`; `api()` pasa de 10 s → `Offline` en la consola y error en la app.
- [ ] Implementar. En la app, `AbortController` con temporizador (React Native no asegura `AbortSignal.timeout`).
- [ ] Commit.

### Task 5: Cartel y pedidos guardados

**Files:** Create `apps/console/src/Banner.tsx`, `Banner.test.tsx`. Modify `App.tsx`, `MapOnly.tsx`, `OrderForm.tsx` (exporta `savedOrders(): number`), `styles.css`. Test `OrderForm.test.tsx`.

Textos exactos: `Sin conexión desde las HH:MM — reconectando…`, `Conectando…`, `1 pedido guardado en esta computadora: se manda solo al volver`, `N pedidos guardados en esta computadora: se mandan solos al volver`.

- [ ] Tests que fallan: los textos en singular y plural; un 500 al cargar guarda el pedido y vacía el formulario; un pedido que siempre da 500 no traba al siguiente.
- [ ] Implementar y ajustar el test que esperaba reintento a mano con 500. Commit.

### Task 6: Choferes simulados como los reales y noche de fallas

**Files:** Modify `apps/simulator/src/driver.ts`, `orders.ts` (manda `id`). Create `apps/simulator/src/faults.test.ts`, `apps/simulator/vitest.config.ts` (archivos en serie). Test `driver.test.ts`.

- [ ] El chofer simulado, al conectar, manda su estado y consulta `/driver/me`: adopta el viaje que diga el servidor. Si la conexión la corta el servidor, vuelve en 1–10 s; el corte simulado sigue en 5–60 s. Desde la primera señal de vida, 25 s sin mensajes cuentan como corte.
- [ ] Noche de fallas: reloj acelerado, doble generador en hora pico, cinco fallas y las comprobaciones de la sección 6 del diseño. Alrededor de un minuto.
- [ ] Commit.

### Task 7: Verificación y cierre
- [ ] Typecheck y todos los tests. Navegador con servidor real: `kill -9` y base parada, cartel en claro y oscuro a 1440 y 1024 px.
- [ ] `STATUS.md` (máximo 100 líneas). Preguntar antes de subir y mergear.
