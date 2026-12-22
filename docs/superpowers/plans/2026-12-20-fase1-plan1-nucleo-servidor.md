# Fase 1 · Plan 1 — Núcleo: servidor de despacho + simulador

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Servidor que recibe pedidos, despacha móviles por tiempo de llegada real (OSRM), maneja fila de la central, ofertas con timeout, despacho manual, sanciones, programados, mensajería, cierre de turno; y un simulador headless que lo ejercita con choferes y pedidos virtuales por la API real.

**Architecture:** Monorepo pnpm. `packages/core` = lógica de dominio pura (sin red ni DB) + tipos del protocolo, 100% testeada con unit tests. `apps/server` = Fastify (HTTP + WebSocket) + Postgres con SQL plano; orquesta el dominio; un `tick` cada segundo resuelve timeouts, programados y señal leyendo plazos persistidos (resistente a reinicios). `apps/simulator` = cliente headless que usa los mismos endpoints que usarán la consola y la app.

**Tech Stack:** Node 22, TypeScript 5 (strict), pnpm workspaces, Vitest, Fastify 5 + `@fastify/websocket`, `postgres` (porsager), Postgres 16, OSRM (`osrm/osrm-backend`), Docker Compose. Hash de contraseñas con `node:crypto` scrypt (sin dependencia).

**Spec:** `docs/superpowers/specs/2026-12-20-remiseria-fase1-design.md`

**Planes siguientes:** Plan 2 (consola web del operador), Plan 3 (app de choferes React Native). Ambos consumen la API y el protocolo definidos acá.

## Global Constraints

- Todo en TypeScript `strict: true`; identificadores en inglés, textos visibles en español.
- Un pedido **nunca desaparece**: todo cambio de estado se persiste junto con un evento en `order_events`, en la misma transacción.
- Despacho por **tiempo de llegada por calles** (OSRM), no línea recta. Fallback a distancia sólo si OSRM no responde (ver Task 9).
- Oferta al chofer: **60 s** (configurable). Rechazo o sin respuesta → **despacho manual**, sin reofrecer automáticamente.
- Despacho manual también es oferta de 60 s; su rechazo **cuenta** para sanción automática.
- Sanción automática por defecto: **3 rechazos/no respuestas en 60 min → 15 min**. Sanción manual: **motivo obligatorio**. Las sanciones son del **chofer**.
- Programados: se despachan **15 min antes** (configurable).
- Fila de la central: sólo pedidos con canal `in_person`; entra el móvil **libre dentro de la zona**, sin aviso; **sale si deja la zona** o pasa a ocupado; sin señal conserva el lugar pero requiere confirmación del operador.
- Móvil = chofer + auto; un auto no puede estar en dos sesiones activas.
- Login seguro: nada de contraseñas derivadas del DNI; scrypt + token de sesión aleatorio.
- Ciudad: San Francisco, Córdoba, Argentina. bbox OSRM: `-62.16,-31.50,-62.00,-31.36`.
- Decisiones del plan (no del spec): señal perdida si no llega posición en **45 s**; el chofer envía posición cada **10 s**; `tick` cada **1 s**.

## Review Focus

1. **Reinicio del servidor con ofertas en curso** → al volver, las ofertas vencidas pasan a manual y las vigentes siguen; ningún pedido queda en `offered` para siempre. (Task 13, test `recovers expired offers after restart`)
2. **Aceptación tardía o doble asignación** (chofer acepta después del timeout; dos operadores asignan el mismo pedido) → gana una sola transición; la otra recibe conflicto. (Task 8 `conditional update rejects stale status`, Task 13 `late accept is rejected`)
3. **Un móvil con oferta pendiente recibe otra** → nunca; está excluido de candidatos. (Task 2 y Task 4 `excludes moviles with pending offer`)
4. **Consola o chofer se reconectan** (microcorte, WiFi↔datos) → reciben un snapshot completo; el chofer retoma la misma sesión sin duplicar móvil ni perder su lugar en la fila si no salió de la zona. (Task 12 `reconnect sends snapshot`, `reconnect keeps queue place`)
5. **OSRM caído** → el pedido igual se despacha (estimación por distancia) y se avisa al operador; nunca queda trabado. (Task 9 `falls back to distance when OSRM fails`)

---

## Estructura de archivos

```
package.json, pnpm-workspace.yaml, tsconfig.base.json, docker-compose.yml, .env.example, .gitignore
infra/osrm/prepare.sh                 # descarga Argentina, recorta bbox, procesa OSRM
packages/core/src/
  types.ts        # Filter, Payment, Channel, LatLon, Order, Movil, Sanction, DispatchConfig, DEFAULT_CONFIG
  order.ts        # applyEvent (máquina de estados)
  eligibility.ts  # hasSignal, matchesFilters, eligible
  queue.ts        # pointInPolygon, updateQueue, removeFromQueue
  dispatch.ts     # decideDispatch
  sanctions.ts    # isSanctioned, needsAutoSanction
  schedule.ts     # isDue
  shift.ts        # summarizeShift
  protocol.ts     # mensajes WS + parseDriverMsg
  index.ts
apps/server/src/
  db.ts, migrate.ts, migrations/001_init.sql
  repos/orders.ts, repos/people.ts, repos/sanctions.ts, repos/messages.ts, repos/shift.ts, repos/config.ts
  auth.ts, eta.ts, fleet.ts, hub.ts, dispatcher.ts, tick.ts, geocode.ts
  routes/auth.ts, routes/orders.ts, routes/sanctions.ts, routes/messages.ts, routes/shift.ts, routes/admin.ts
  app.ts (buildApp), main.ts, seed.ts
apps/simulator/src/
  driver.ts, orders.ts, sim.ts
```

Tests junto al código: `*.test.ts`. Tests del servidor que tocan DB usan `TEST_DATABASE_URL` (Postgres `db_test` de docker compose).

---

### Task 1: Monorepo + tipos del dominio + máquina de estados del pedido

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `packages/core/package.json`, `packages/core/tsconfig.json`, `packages/core/src/types.ts`, `packages/core/src/order.ts`, `packages/core/src/index.ts`
- Test: `packages/core/src/order.test.ts`

**Interfaces:**
- Produces (`types.ts`):
```ts
export type Filter = 'transfer'|'trunk'|'vip'|'female_driver'|'ac'|'debit'|'no_gnc'|'wheelchair'|'tickets';
export type Payment = 'cash'|'transfer'|'debit'|'qr'|'company'|'art';
export type Channel = 'in_person'|'whatsapp'|'phone'|'other';
export type LatLon = { lat: number; lon: number };
export type OrderStatus = 'scheduled'|'pending'|'offered'|'manual'|'assigned'|'en_route'|'on_board'|'finished'|'cancelled';
export interface Order {
  id: string; status: OrderStatus; address: string; pickup: LatLon;
  observation: string | null; filters: Filter[]; payment: Payment; prepaid: boolean;
  channel: Channel; phone: string | null; scheduledAt: Date | null;
  driverId: string | null; offerDeadline: Date | null; everManual: boolean;
  createdAt: Date; finishedAt: Date | null; cancelReason: string | null;
}
export type OrderEvent =
  | { type: 'dispatch' }
  | { type: 'offer'; driverId: string; deadline: Date }
  | { type: 'accept'; driverId: string }
  | { type: 'reject'; driverId: string; reason: 'rejected'|'timeout' }
  | { type: 'to_manual'; reason: 'no_candidates'|'queue_declined' }
  | { type: 'start_route' } | { type: 'pickup' } | { type: 'finish' }
  | { type: 'cancel'; reason: string };
export interface DispatchConfig {
  offerTimeoutSec: number; scheduledLeadMin: number; signalLostAfterSec: number;
  autoSanctionThreshold: number; autoSanctionWindowMin: number; autoSanctionDurationMin: number;
  centralZone: LatLon[];
}
export const DEFAULT_CONFIG: DispatchConfig; // 60, 15, 45, 3, 60, 15, []
```
- Produces (`order.ts`): `class InvalidTransition extends Error`; `applyEvent(order: Order, ev: OrderEvent, now: Date): Order` (pura, devuelve copia).

Transiciones válidas (cualquier otra lanza `InvalidTransition`):

| desde | evento | hacia | efectos |
|---|---|---|---|
| scheduled | dispatch | pending | |
| pending, manual | offer | offered | `driverId`, `offerDeadline` |
| pending | to_manual | manual | `everManual=true` |
| offered | accept (mismo `driverId`, `now <= offerDeadline`) | assigned | `offerDeadline=null` |
| offered | reject (mismo `driverId`) | manual | `driverId=null`, `offerDeadline=null`, `everManual=true` |
| assigned → en_route → on_board → finished | start_route / pickup / finish | | `finishedAt=now` en finish |
| scheduled, pending, offered, manual, assigned, en_route | cancel (reason no vacío tras trim) | cancelled | `cancelReason` |

- [ ] **Step 1:** Crear workspace (`pnpm-workspace.yaml` con `packages/*`, `apps/*`), `tsconfig.base.json` (strict, ES2022, NodeNext), script raíz `"test": "pnpm -r test"`, vitest en `packages/core`.
- [ ] **Step 2: Tests fallando** en `order.test.ts` con helper `mkOrder(partial)`:
  - `scheduled order dispatches to pending`
  - `offer sets driver and deadline`
  - `accept by offered driver before deadline assigns` → `assigned`, `offerDeadline` null
  - `accept after deadline throws InvalidTransition`
  - `accept by other driver throws InvalidTransition`
  - `reject sends to manual and marks everManual` → `driverId` null
  - `trip lifecycle reaches finished with finishedAt`
  - `cancel requires non-empty reason` → `'  '` lanza
  - `cannot cancel finished order`
- [ ] **Step 3:** `pnpm --filter core test` → FAIL (módulo inexistente).
- [ ] **Step 4:** Implementar `types.ts`, `order.ts` (`switch` sobre `ev.type`), exportar desde `index.ts`.
- [ ] **Step 5:** `pnpm --filter core test` → PASS.
- [ ] **Step 6:** Commit `feat(core): tipos de dominio y máquina de estados del pedido`.

### Task 2: Elegibilidad de móviles

**Files:**
- Create: `packages/core/src/eligibility.ts`, `packages/core/src/sanctions.ts`; Test: `eligibility.test.ts`, `sanctions.test.ts`
- Modify: `packages/core/src/types.ts`

**Interfaces:**
- Produces (`types.ts`):
```ts
export interface Movil {
  driverId: string; vehicleId: string; driverAttrs: Filter[]; vehicleAttrs: Filter[];
  state: 'free'|'busy'; connected: boolean; lastFix: { at: Date; pos: LatLon } | null;
  pendingOfferOrderId: string | null;
}
export interface Sanction { id: string; driverId: string; from: Date; until: Date; kind: 'auto'|'manual'; reason: string; createdBy: string | null; liftedAt: Date | null }
```
- Produces:
  - `isSanctioned(driverId: string, sanctions: Sanction[], now: Date): boolean` (`sanctions.ts`) — `from <= now < until` y `liftedAt === null`.
  - `hasSignal(m: Movil, now: Date, cfg: DispatchConfig): boolean` — conectado y última posición ≤ `signalLostAfterSec`.
  - `matchesFilters(m: Movil, filters: Filter[]): boolean` — cada filtro está en `driverAttrs ∪ vehicleAttrs`.
  - `eligible(order: Order, moviles: Movil[], sanctions: Sanction[], now: Date, cfg: DispatchConfig, opts?: { ignoreSignal?: boolean }): Movil[]` — libre, conectado, con señal (salvo `ignoreSignal`), sin oferta pendiente, no sancionado, cumple filtros.

- [ ] **Step 1: Tests fallando:** `active sanction blocks until 'until'`, `lifted sanction does not block`, `requires free state`, `requires signal within 45s`, `ignoreSignal admits stale fix but still requires connected`, `excludes moviles with pending offer`, `filters combine driver and vehicle attrs` (`female_driver` en chofer + `trunk` en auto satisface `['female_driver','trunk']`), `excludes sanctioned driver`.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(core): elegibilidad de móviles y sanción activa`.

### Task 3: Fila de la central

**Files:**
- Create: `packages/core/src/queue.ts`, Test: `packages/core/src/queue.test.ts`

**Interfaces:**
- Produces:
  - `type QueueEntry = { driverId: string; since: Date }`
  - `pointInPolygon(p: LatLon, poly: LatLon[]): boolean` — ray casting; polígono con <3 puntos → `false`.
  - `updateQueue(queue: QueueEntry[], driverId: string, pos: LatLon | null, state: 'free'|'busy', zone: LatLon[], now: Date): QueueEntry[]`
    - `pos === null` (sin posición nueva, p.ej. sin señal) → sin cambios.
    - libre y dentro: si no estaba → agregar al final con `since=now`; si estaba → conserva `since`.
    - fuera de zona u ocupado → quitar.
  - `removeFromQueue(queue: QueueEntry[], driverId: string): QueueEntry[]` (logout / confirmación negativa).

- [ ] **Step 1: Tests fallando:** `point inside square`, `point outside square`, `free inside joins at end`, `staying inside keeps original since`, `leaving zone loses place`, `becoming busy leaves queue`, `null position keeps place`, `order is by arrival`.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(core): fila FIFO de la central`.

### Task 4: Decisión de despacho

**Files:**
- Create: `packages/core/src/dispatch.ts`, Test: `packages/core/src/dispatch.test.ts`

**Interfaces:**
- Consumes: `eligible`, `hasSignal`, `QueueEntry`.
- Produces:
```ts
export type DispatchDecision =
  | { kind: 'offer'; driverId: string; via: 'queue'|'eta' }
  | { kind: 'confirm_queue'; driverId: string }
  | { kind: 'manual'; reason: 'no_candidates' };
export function decideDispatch(i: {
  order: Order; moviles: Movil[]; queue: QueueEntry[]; sanctions: Sanction[];
  etaSec: Map<string, number>; now: Date; cfg: DispatchConfig; skipQueue?: Set<string>;
}): DispatchDecision;
```
Algoritmo:
1. Si `order.channel === 'in_person'`: recorrer `queue` en orden, saltando `skipQueue`; tomar el primero que esté en `eligible(..., { ignoreSignal: true })`. Con señal → `offer via queue`; sin señal → `confirm_queue`.
2. Si no hubo: entre `eligible(...)` con ETA en `etaSec`, el de menor ETA (empate → menor `driverId`) → `offer via eta`.
3. Si no hay → `manual`.

- [ ] **Step 1: Tests fallando:** `in_person uses queue head over closer movil`, `queue head without signal asks confirmation`, `skipQueue moves to next in queue`, `queue head not matching filters is skipped`, `non in_person ignores queue and picks min eta`, `movil without eta is not chosen`, `excludes moviles with pending offer`, `no candidates goes manual`.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(core): decisión de despacho (fila + ETA)`.

### Task 5: Sanción automática, programados y resumen de turno

**Files:**
- Modify: `packages/core/src/sanctions.ts`; Create: `packages/core/src/schedule.ts`, `packages/core/src/shift.ts`
- Test: `sanctions.test.ts`, `schedule.test.ts`, `shift.test.ts`

**Interfaces:**
- `needsAutoSanction(rejectionTimes: Date[], lastAutoFrom: Date | null, now: Date, cfg: DispatchConfig): boolean` — cuenta rechazos en `[now - window, now]` y posteriores a `lastAutoFrom`; `>= threshold`.
- `isDue(order: Order, now: Date, cfg: DispatchConfig): boolean` — `status==='scheduled' && scheduledAt - leadMin <= now`.
- `summarizeShift(orders: Order[], from: Date, to: Date): ShiftSummary`
```ts
export interface ShiftSummary {
  finishedAuto: number; finishedManual: number; cancelled: number;
  scheduledPending: { id: string; scheduledAt: Date; address: string; observation: string | null }[];
}
```
  `finished*` = `finishedAt` en `[from,to)`, separado por `everManual`; `cancelled` = cancelados creados en el rango; `scheduledPending` = `status==='scheduled'`, por `scheduledAt` ascendente.

- [ ] **Step 1: Tests fallando:** `3 rejections in 60 min triggers`, `rejections older than window ignored`, `rejections before last auto sanction ignored`, `scheduled due 15 min before`, `scheduled not due 16 min before`, `summary splits auto and manual`, `summary lists pending scheduled sorted`.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(core): sanción automática, programados y resumen de turno`.

### Task 6: Protocolo WebSocket

**Files:**
- Create: `packages/core/src/protocol.ts`, Test: `packages/core/src/protocol.test.ts`

**Interfaces (las usan server, simulador, consola y app):**
```ts
// chofer → servidor
export type DriverMsg =
  | { t: 'fix'; lat: number; lon: number }
  | { t: 'state'; state: 'free'|'busy' }
  | { t: 'offer_reply'; orderId: string; accept: boolean }
  | { t: 'trip'; orderId: string; step: 'start_route'|'pickup'|'finish' };
// servidor → chofer
export type ToDriver =
  | { t: 'offer'; orderId: string; address: string; observation: string | null; payment: Payment; scheduledAt: string | null; deadline: string }
  | { t: 'offer_closed'; orderId: string; reason: 'accepted'|'rejected'|'timeout'|'cancelled' }
  | { t: 'trip_state'; orderId: string; status: OrderStatus }
  | { t: 'message'; msg: MessageView }
  | { t: 'sanctioned'; until: string | null };
// servidor → operador
export type ToOperator =
  | { t: 'snapshot'; moviles: MovilView[]; orders: Order[]; queue: QueueEntry[]; sanctions: Sanction[] }
  | { t: 'movil'; movil: MovilView } | { t: 'movil_gone'; driverId: string }
  | { t: 'order'; order: Order } | { t: 'queue'; queue: QueueEntry[] }
  | { t: 'queue_confirm'; orderId: string; driverId: string }
  | { t: 'sanction'; sanction: Sanction } | { t: 'message'; msg: MessageView }
  | { t: 'warning'; text: string };
export type MovilView = Movil & { signal: boolean; sanctioned: boolean; label: string };
export interface MessageView { id: string; from: string; to: string; text: string | null; audioUrl: string | null; at: string }
export function parseDriverMsg(raw: string): DriverMsg | null; // valida forma y tipos; lat ∈ [-90,90], lon ∈ [-180,180]
```
- [ ] **Step 1: Tests fallando:** `parses valid fix`, `rejects fix out of range`, `rejects unknown t`, `rejects non-json`, `parses offer_reply`.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar `parseDriverMsg` a mano (sin dependencia). **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(core): protocolo WebSocket`.

### Task 7: Infra: Postgres + OSRM de San Francisco

**Files:**
- Create: `docker-compose.yml`, `infra/osrm/prepare.sh`, `.env.example`, `.gitignore` (`data/`, `.env`, `node_modules`)

Servicios: `db` (postgres:16, puerto 5432, volumen), `db_test` (postgres:16, puerto 5433, tmpfs), `osrm` (`osrm/osrm-backend`, `osrm-routed --algorithm mld /data/sf.osrm`, puerto 5000, monta `data/osrm`).
`prepare.sh`: descarga `https://download.geofabrik.de/south-america/argentina-latest.osm.pbf` a `data/osrm/`, recorta con `osmium extract -b -62.16,-31.50,-62.00,-31.36` a `sf.osm.pbf` (imagen docker con osmium-tool), corre `osrm-extract -p /opt/car.lua`, `osrm-partition`, `osrm-customize`. Idempotente (no re-descarga si existe; `--refresh` fuerza, para la actualización semanal del spec).

- [ ] **Step 1:** Escribir archivos.
- [ ] **Step 2:** `bash infra/osrm/prepare.sh && docker compose up -d` → contenedores `healthy`/`running`.
- [ ] **Step 3: Verificar ruta real:** `curl "http://localhost:5000/route/v1/driving/-62.0830,-31.4280;-62.0700,-31.4250"` → JSON con `"code":"Ok"` y `duration` > 0.
- [ ] **Step 4:** Commit `chore(infra): postgres y OSRM de San Francisco`.

### Task 8: Esquema de DB, migraciones y repositorio de pedidos

**Files:**
- Create: `apps/server/package.json`, `apps/server/src/db.ts`, `apps/server/src/migrate.ts`, `apps/server/src/migrations/001_init.sql`, `apps/server/src/repos/orders.ts`
- Test: `apps/server/src/repos/orders.test.ts`

Tablas (`001_init.sql`): `operators(id, username unique, pass_hash, role 'operator'|'admin', active)`, `drivers(id, username unique, pass_hash, name, attrs text[], active)`, `vehicles(id, plate unique, label, attrs text[], active)`, `driver_vehicles(driver_id, vehicle_id)`, `sessions(token pk, kind 'operator'|'driver', subject_id, vehicle_id null, created_at, revoked_at null)` + índice único parcial `on sessions(vehicle_id) where revoked_at is null and vehicle_id is not null` (un auto, una sesión), `orders(...campos de Order..., updated_at)`, `order_events(id, order_id, at, event jsonb, actor text)`, `sanctions(...campos de Sanction)`, `rejections(driver_id, order_id, at)`, `messages(id, from_id, to_id, text, audio_path, at)`, `shift_closures(id, operator_id, from_at, closed_at, summary jsonb, lost_items text, complaints text, notes text)`, `places(id, name, address, lat, lon)`, `config(key pk, value jsonb)`.
`migrate.ts`: aplica `migrations/*.sql` en orden, registra en `schema_migrations`.

**Interfaces:**
- `createDb(url: string): Sql`
- `migrate(sql: Sql): Promise<void>`
- `repos/orders.ts`:
  - `insertOrder(sql, o: Order, actor: string): Promise<void>` — inserta + evento `{type:'created'}`.
  - `class StaleOrder extends Error`
  - `getOrder(sql, id: string): Promise<Order | null>`
  - `transitionOrder(sql, id: string, ev: OrderEvent, now: Date, actor: string): Promise<Order>` — en transacción: `select ... for update`, `applyEvent`, `update ... where id=$1 and status=$prev`, insert evento; `InvalidTransition` o 0 filas → `StaleOrder`.
  - `activeOrders(sql, now: Date): Promise<Order[]>` — no terminales, más finalizados/cancelados de las últimas 12 h.
  - `expiredOffers(sql, now: Date): Promise<Order[]>` — `status='offered' and offer_deadline < now`.
  - `dueScheduled(sql, now: Date, leadMin: number): Promise<Order[]>`.
  - `ordersBetween(sql, from: Date, to: Date): Promise<Order[]>` (incluye `scheduled`).
  - `recentAddressesByPhone(sql, phone: string, limit = 5): Promise<{ address: string; pickup: LatLon }[]>` (distintas, más recientes primero).

- [ ] **Step 1: Tests fallando** (DB real `TEST_DATABASE_URL`, `beforeEach` trunca): `insert then read active`, `transition persists order and event`, `conditional update rejects stale status` (dos `transitionOrder` concurrentes `accept` sobre el mismo pedido → uno resuelve, el otro `StaleOrder`), `expiredOffers returns only past deadlines`, `phone suggestions are distinct and recent first`.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(server): esquema y repositorio de pedidos`.

### Task 9: Proveedor de ETA (OSRM con fallback)

**Files:**
- Create: `apps/server/src/eta.ts`, Test: `apps/server/src/eta.test.ts`

**Interfaces:**
- `interface EtaProvider { etas(from: { id: string; pos: LatLon }[], to: LatLon): Promise<{ etaSec: Map<string, number>; degraded: boolean }> }`
- `createOsrmEta(baseUrl: string, fetchImpl = fetch, timeoutMs = 2000): EtaProvider` — una llamada `GET /table/v1/driving/{coords}?sources=0;..;n-1&destinations=n` (OSRM usa `lon,lat`). `null` → se omite. Ante error/timeout: `degraded=true` y ETA = distancia haversine / 8.33 m/s.
  `// shortcut: el fallback ignora calles; sólo para que nunca se trabe un pedido si OSRM cae.`

- [ ] **Step 1: Tests fallando** (con `fetchImpl` falso): `builds table url with lon,lat order`, `maps durations by id`, `null duration omitted`, `falls back to distance when OSRM fails` → `degraded: true` y orden coherente con distancia, `empty from returns empty map without calling fetch`.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(server): ETA por calles con OSRM`.

### Task 10: Autenticación (operadores y choferes)

**Files:**
- Create: `apps/server/src/auth.ts`, `apps/server/src/repos/people.ts`, `apps/server/src/routes/auth.ts`, `apps/server/src/app.ts`, `apps/server/src/main.ts`, `apps/server/src/seed.ts`
- Test: `apps/server/src/auth.test.ts`, `apps/server/src/routes/auth.test.ts`

**Interfaces:**
- `hashPassword(p: string): Promise<string>` (scrypt, salt 16 B, formato `scrypt$salt$hash` base64); `verifyPassword(p: string, stored: string): Promise<boolean>` (`timingSafeEqual`).
- `buildApp(deps: { sql: Sql; eta: EtaProvider; now?: () => Date; audioDir: string; fetchImpl?: typeof fetch }): Promise<FastifyInstance>` — registra rutas y WS; `now` y `fetchImpl` inyectables para tests.
- `requireAuth(kind: 'operator'|'driver'|'admin')` hook Fastify → `req.auth = { kind, subjectId, vehicleId }`; 401 si falta/revocado; `admin` también satisface `operator`.
- `POST /auth/operator/login {username, password}` → `200 {token, role}` | `401`.
- `POST /auth/driver/login {username, password, vehicleId?}` → `200 {token, vehicleId}`; >1 auto sin elegir → `409 {error:'choose_vehicle', vehicles:[{id,label}]}`; auto en uso → `409 {error:'vehicle_in_use'}` (por el índice único).
- `POST /auth/logout` → revoca token.
- `seed.ts`: crea admin desde `ADMIN_USER`/`ADMIN_PASS` si no existe.
- Validación de body con JSON schema de Fastify en todas las rutas; contraseñas nuevas ≥ 6 caracteres.

- [ ] **Step 1: Tests fallando:** `hash verifies and rejects wrong password`, `operator login ok and 401 on bad password`, `driver with one vehicle gets it automatically`, `driver with two vehicles must choose`, `vehicle in use returns 409`, `logout frees vehicle`.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(server): login seguro de operadores y choferes`.

### Task 11: Administración (choferes, autos, lugares, configuración)

**Files:**
- Create: `apps/server/src/routes/admin.ts`, `apps/server/src/repos/config.ts`, Test: `apps/server/src/routes/admin.test.ts`

**Interfaces:**
- Rutas admin: `POST/PUT /admin/drivers` (`username, password?, name, attrs: Filter[], vehicleIds: string[], active`), `POST/PUT /admin/vehicles` (`plate, label, attrs, active`), `POST/PUT/DELETE /admin/places` (`name, address, lat, lon`), `GET/PUT /admin/config` (`Partial<DispatchConfig>`; rangos: `offerTimeoutSec` 15–300, `scheduledLeadMin` 0–120, umbrales ≥ 1, `centralZone` ≥ 3 puntos o vacío).
- `GET /places?q=` (operador): búsqueda por nombre, `ilike`.
- `getConfig(sql): Promise<DispatchConfig>` (merge de `DEFAULT_CONFIG` con tabla `config`).
- Atributos: chofer sólo `female_driver|transfer|debit|tickets`; auto sólo `trunk|vip|ac|no_gnc|wheelchair`.

- [ ] **Step 1: Tests fallando:** `operator cannot access admin (403)`, `create driver with vehicles`, `rejects vehicle attr on driver`, `config rejects offerTimeoutSec 5`, `places search by name`.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(server): administración de choferes, autos, lugares y parámetros`.

### Task 12: Flota en vivo y hub WebSocket

**Files:**
- Create: `apps/server/src/fleet.ts`, `apps/server/src/hub.ts`, Test: `apps/server/src/fleet.test.ts`, `apps/server/src/hub.test.ts`

**Interfaces:**
- `class Fleet(getCfg: () => DispatchConfig)` (memoria; el estado del móvil es efímero, los pedidos no):
  - `connect(driverId, vehicleId, attrs: { driver: Filter[]; vehicle: Filter[] }, label: string): Movil` — si ya existe (reconexión) conserva estado, lugar en fila y oferta pendiente.
  - `disconnect(driverId)` → `connected=false` (no lo borra). `remove(driverId)` (logout) → borra y `removeFromQueue`.
  - `fix(driverId, pos, now)`, `setState(driverId, state, now)` → actualizan la fila con `updateQueue` y `cfg.centralZone`.
  - `list(): Movil[]`, `get(driverId): Movil | undefined`, `queue(): QueueEntry[]`, `setPendingOffer(driverId, orderId | null)`, `dropFromQueue(driverId)`.
- `class Hub`: `GET /ws?token=` autentica por token; operador → `snapshot` al conectar; chofer → `fleet.connect`, re-envía `offer` vigente si tiene pendiente, luego procesa `parseDriverMsg`; inválidos se ignoran con log.
  - `toDriver(driverId, msg: ToDriver)`, `toOperators(msg: ToOperator)`, `toAllDrivers(msg: ToDriver)`.
  - `onDriverMsg(handler: (driverId: string, m: DriverMsg) => Promise<void>)` (lo engancha el Dispatcher).

- [ ] **Step 1: Tests fallando:** `free movil inside zone joins queue`, `reconnect keeps queue place`, `logout removes from queue`, `reconnect sends snapshot` (operador WS recibe `snapshot` con móviles y pedidos activos), `driver reconnect re-sends pending offer`, `invalid driver message is ignored`.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(server): flota en vivo y WebSocket`.

### Task 13: Dispatcher + tick (ofertas, timeouts, manual, fila, recuperación)

**Files:**
- Create: `apps/server/src/dispatcher.ts`, `apps/server/src/tick.ts`, `apps/server/src/repos/sanctions.ts`, Test: `apps/server/src/dispatcher.test.ts`

**Interfaces:**
- `repos/sanctions.ts`: `activeSanctions(sql, now)`, `insertSanction(sql, s: Omit<Sanction,'id'>)`, `liftSanction(sql, id, now)`, `recordRejection(sql, driverId, orderId, at)`, `rejectionsSince(sql, driverId, since)`, `lastAutoSanctionFrom(sql, driverId)`.
- `class Dispatcher(deps: { sql; fleet: Fleet; hub: Hub; eta: EtaProvider; now: () => Date })`
  - `dispatch(orderId: string, skipQueue?: Set<string>): Promise<void>` — carga pedido + config + sanciones activas; ETAs sólo de `eligible`; `decideDispatch`; `offer` → `transitionOrder(offer, deadline=now+offerTimeoutSec)`, `fleet.setPendingOffer`, `toDriver(offer)`; `confirm_queue` → `toOperators(queue_confirm)` (pedido sigue `pending`); `manual` → `to_manual`. Si `degraded` → `toOperators(warning)`. Siempre `toOperators(order)`.
  - `confirmQueue(orderId, driverId, present: boolean)` — `present` → oferta a ese chofer; si no → `fleet.dropFromQueue` y `dispatch(orderId, skip ∪ {driverId})`.
  - `manualAssign(orderId, driverId, actor)` — pedido en `manual`; móvil libre, conectado, sin oferta pendiente, no sancionado → oferta normal; si no → `Conflict` con motivo (la ruta responde 409).
  - `reply(driverId, orderId, accept)` — `accept` → `transitionOrder(accept)`; `StaleOrder` → `toDriver(offer_closed timeout)`; rechazo → `reject`, `recordRejection`, `maybeAutoSanction`. Limpia `pendingOffer`. Notifica a ambos lados.
  - `trip(driverId, orderId, step)` — sólo el chofer asignado; `start_route` pone el móvil `busy`; `finish` lo deja `free`.
  - `cancel(orderId, reason, actor)` — si había oferta, `offer_closed cancelled` al chofer y limpia `pendingOffer`.
  - `maybeAutoSanction(driverId)` — `needsAutoSanction` → sanción `auto` de `autoSanctionDurationMin`, `toDriver(sanctioned)`, `toOperators(sanction)`.
- `startTick(d: Dispatcher, intervalMs = 1000): () => void` — por tick: (a) `expiredOffers` → `reject(timeout)` + rechazo + auto-sanción; (b) `dueScheduled` → evento `dispatch` + `dispatch()`; (c) móviles cuya señal cambió → `toOperators(movil)`. Un error en un pedido se loguea y no frena el resto. `d.runTickOnce()` expuesto para tests.
- Como los plazos viven en DB, al arrancar el servidor el primer tick resuelve ofertas vencidas durante la caída; las vigentes se re-envían al reconectarse el chofer (Task 12).

- [ ] **Step 1: Tests fallando** (DB real, `EtaProvider` falso, `now` controlado, hub espía):
  - `offers to min eta movil`
  - `in_person offers to queue head`
  - `queue head without signal emits queue_confirm; negative confirm skips to next`
  - `accept assigns and clears pending offer`
  - `reject goes to manual and records rejection`
  - `timeout in tick goes to manual`
  - `late accept is rejected` (acepta después del vencimiento → `offer_closed timeout`, pedido en `manual`)
  - `third rejection within hour sanctions driver for 15 min`
  - `manual assign is an offer and its rejection counts`
  - `manual assign to busy movil fails`
  - `scheduled order dispatches 15 min before`
  - `recovers expired offers after restart` (pedido `offered` vencido en DB, nuevo `Dispatcher` + `runTickOnce` → `manual`)
  - `no candidates goes manual`
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(server): despacho con ofertas, timeouts, fila y recuperación`.

### Task 14: API de pedidos, sugerencias y geocodificación

**Files:**
- Create: `apps/server/src/routes/orders.ts`, `apps/server/src/geocode.ts`, Test: `apps/server/src/routes/orders.test.ts`, `apps/server/src/geocode.test.ts`

**Interfaces:**
- `POST /orders` (operador) body `{address, pickup: LatLon, observation?, filters: Filter[], payment, prepaid, channel, phone?, scheduledAt?}`. `pickup` dentro del bbox de la ciudad (si no → 400). `scheduledAt` futuro → `scheduled`; si no → `pending` + `dispatcher.dispatch`. `201 Order`.
- `POST /orders/:id/cancel {reason}`, `POST /orders/:id/assign {driverId}`, `POST /orders/:id/queue-confirm {driverId, present}` → delegan en `Dispatcher`; `StaleOrder`/`Conflict` → 409.
- `GET /orders/active` → `activeOrders`.
- `GET /suggest/phone/:phone` → `recentAddressesByPhone`.
- `geocode(q: string, deps: { sql; fetchImpl?: typeof fetch }): Promise<{ label: string; pickup: LatLon; source: 'place'|'history'|'osm' }[]>` — orden: `places` por nombre, historial por dirección (`ilike`), Nominatim con `viewbox=-62.16,-31.36,-62.00,-31.50&bounded=1&countrycodes=ar`, User-Agent genérico `remis-central/0.1`, timeout 3 s; error de Nominatim → sólo resultados locales.
  `// shortcut: Nominatim público (máx 1 req/s); pasar a Nominatim autoalojado antes de operar con tráfico real.`
- `GET /geocode?q=` → `geocode`. Lista vacía es válida: la consola permite marcar el punto con clic (Plan 2).

- [ ] **Step 1: Tests fallando:** `creates pending order and dispatches`, `creates scheduled order without dispatching`, `rejects pickup outside city`, `rejects unknown filter`, `cancel without reason 400`, `assign conflict returns 409`, `geocode prefers places then history then osm`, `geocode survives nominatim failure`.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(server): API de pedidos, sugerencias por teléfono y geocodificación`.

### Task 15: Sanciones manuales y mensajería (texto + audio)

**Files:**
- Create: `apps/server/src/routes/sanctions.ts`, `apps/server/src/routes/messages.ts`, `apps/server/src/repos/messages.ts`, Test: `apps/server/src/routes/sanctions.test.ts`, `apps/server/src/routes/messages.test.ts`

**Interfaces:**
- `POST /sanctions {driverId, minutes (1–1440), reason}` (operador; `reason` no vacío) → `manual`, notifica. `POST /sanctions/:id/lift` → `liftedAt=now`, notifica `sanctioned {until:null}`. `GET /sanctions/active`.
- `POST /messages {to: driverId | 'all', text}` (operador) → persiste, `toDriver`/`toAllDrivers` (conectados) y eco a operadores.
- `POST /messages/audio?to=<driverId|all|operators>` con body `audio/*` (máx 2 MB, `addContentTypeParser` como buffer). Chofer sólo `to=operators`. Guarda en `audioDir/<id>.<ext>`, persiste, notifica con `audioUrl=/audio/<id>`.
- `GET /audio/:id` (autenticado) → stream con su content-type.
- `GET /messages?since=` → historial (para reconexión).

- [ ] **Step 1: Tests fallando:** `manual sanction requires reason`, `sanctioned driver is excluded from dispatch`, `lift restores eligibility`, `broadcast reaches all connected drivers`, `driver audio goes to operators`, `driver cannot send audio to another driver (403)`, `audio over 2MB rejected (413)`, `audio is retrievable after upload`.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(server): sanciones manuales y mensajería con audio`.

### Task 16: Cierre de turno

**Files:**
- Create: `apps/server/src/routes/shift.ts`, `apps/server/src/repos/shift.ts`, Test: `apps/server/src/routes/shift.test.ts`

**Interfaces:**
- `GET /shift/summary` → `{ from, to, summary: ShiftSummary }`; `from` = `closed_at` del último cierre (o 12 h atrás si no hay), `to` = ahora.
- `POST /shift/close {lostItems, complaints, notes}` → recalcula el resumen en el servidor (no confía en el cliente), persiste en `shift_closures`, devuelve el cierre.
- `GET /shift/last` → último cierre (la consola lo muestra al abrir).

- [ ] **Step 1: Tests fallando:** `summary covers since last closure`, `close persists server-computed summary`, `last returns most recent closure`.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(server): cierre de turno`.

### Task 17: Simulador

**Files:**
- Create: `apps/simulator/package.json`, `apps/simulator/src/driver.ts`, `apps/simulator/src/orders.ts`, `apps/simulator/src/sim.ts`, Test: `apps/simulator/src/driver.test.ts`

**Interfaces:**
- `mulberry32(seed: number): () => number` (rng reproducible, en `sim.ts`).
- `class SimDriver(opts: { baseUrl; username; password; rng: () => number; osrmUrl; behavior: { accept: number; reject: number; ignore: number; dropPerHour: number }; wsFactory?; fetchImpl? })`
  - `start()`: login, WS, cada 10 s envía `fix` avanzando sobre la geometría de una ruta OSRM (`/route/v1/driving/...?geometries=geojson`) hacia un destino aleatorio dentro del bbox; con prob. `dropPerHour` cierra el WS 5–60 s y reconecta.
  - Ante `offer`: según `behavior` acepta (tras 3–20 s), rechaza, o no responde. Si acepta: va al pickup, `start_route` → `pickup` → viaje 5–20 min → `finish` → `free`.
  - Libre: con prob. 0.2 vuelve a la central (ejercita la fila).
- `startOrderGenerator(opts: { baseUrl; token; rng; profile: 'normal'|'busy'; inPersonShare: number })` — 10 pedidos/h (`busy`: ×2, picos ×4 entre 03:00–05:00 de reloj simulado); pickup = lugar precargado (50%) o punto aleatorio en bbox; 5% programados a +20–60 min; filtros al azar en 10%; `inPersonShare` por defecto 0.3.
- CLI `pnpm --filter simulator start --drivers 25 --profile normal --seed 42 --minutes 60`: crea (idempotente vía admin API) choferes `sim01..simNN` y autos, arranca todo, imprime cada 30 s pedidos por estado, móviles por estado y largo de fila.

- [ ] **Step 1: Tests fallando** (WS y fetch falsos): `accepts offer when roll below accept`, `ignores offer when roll in ignore band`, `completes trip lifecycle in order`, `reconnects after drop`.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(simulator): choferes y pedidos virtuales`.

### Task 18: Prueba de punta a punta con el simulador + README

**Files:**
- Create: `apps/simulator/src/e2e.test.ts`; Modify: `README.md`

Levanta `buildApp` contra `db_test` y OSRM real, siembra zona de la central y 10 choferes, corre simulador con reloj acelerado (`now` inyectado, tick 50 ms) equivalente a 2 h de noche `busy`, seed fija.

- [ ] **Step 1: Test** `no order is ever lost under simulated night`:
  - pedidos creados por el generador == filas en `orders`;
  - ningún pedido `offered` con `offerDeadline < now - 2s`;
  - todo pedido no terminal aparece en `activeOrders`;
  - cada pedido `finished` tiene eventos `offer` → `accept` → `start_route` → `pickup` → `finish` en orden;
  - al menos un pedido `in_person` se ofreció a un móvil que estaba en la fila;
  - al menos una sanción automática ocurrió (2 choferes con `ignore` alto).
- [ ] **Step 2:** `docker compose up -d db_test osrm && pnpm --filter simulator test e2e` → PASS. Si falla, reproducir el bug con un test unitario en la task dueña y corregir ahí.
- [ ] **Step 3:** `README.md`: requisitos, `prepare.sh`, `docker compose up`, `pnpm seed`, `pnpm dev`, correr el simulador; enlace al spec y a este plan.
- [ ] **Step 4:** `pnpm test` completo → PASS.
- [ ] **Step 5:** Commit `test: e2e con simulador, ningún pedido se pierde`.
