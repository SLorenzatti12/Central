# Paridad AirTrack — Grupo 1 (mapa y tablas) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que la consola muestre lo que las operadoras usan hoy en AirTrack:
- casita con dirección en el mapa;
- línea del móvil al pedido;
- mapa en otra ventana;
- columnas Distancia, Salida y Operador;
- el usuario de la operadora en la barra de estado.

**Architecture:**
- El pedido (`Order` en `@central/core`) suma tres datos: `distanceM`, `startedAt` y `createdByName`. Los fija la máquina de estados (`applyEvent`) y los guarda el servidor.
- La distancia sale de OSRM (`annotations=duration,distance`) en la misma consulta que ya calcula los ETA.
- La consola sólo dibuja.
- La página "solo mapa" es la misma app abierta con `?mapa`, con su propia conexión `useLive`.

**Tech Stack:** Node 24, TypeScript strict, ESM, Fastify 5, `postgres` (SQL plano), React 18 + react-leaflet 4, Vitest 2, pnpm (siempre `corepack pnpm`).

**Spec:** `docs/superpowers/specs/2026-12-22-paridad-grupo1-mapa-tablas-design.md`

## Global Constraints

- Textos visibles en español.
- Distancia en km con un decimal y coma decimal: `1250` → `"1,3 km"`. Sin dato se muestra vacía.
- La distancia se mide por calle (OSRM). Si OSRM cayó y se usó la estimación por línea recta (`degraded`), la distancia queda `null`.
- "Salida" = hora HH:MM del paso `start_route`. Vacía si todavía no salió.
- "Operador" = **usuario** del operador que cargó el pedido (los operadores no tienen campo nombre). Se copia al crear el pedido.
- La línea móvil→pedido se ve sólo con el pedido en `assigned` o `en_route`. Es una recta.
- Los pedidos viejos quedan con los tres campos en `null`. Nada se recalcula.
- `@central/core` en la consola: sólo `import type`.
- Comandos de tests: `corepack pnpm --filter <pkg> test`. Los tests del servidor usan la base de test de Docker en el puerto 5433.

## Review Focus

1. **Asignación manual desde la consola (Asignar).** La oferta también lleva distancia: se calcula para ese único móvil. Si el móvil no tiene posición, queda `null`. Lo prueba Task 2.
2. **OSRM caído.** El pedido se ofrece igual (comportamiento actual) y `distanceM` queda `null`, no un número inventado. Lo prueba Task 2.
3. **Reofertas.** Si un pedido rechazado se ofrece a otro móvil, `distanceM` pasa a ser la del nuevo móvil, no la del anterior. Lo prueba Task 1.
4. **Pedido en `assigned` cuyo móvil no tiene posición.** No se dibuja la línea y la consola no se rompe. Lo prueba Task 4.
5. **Ventana de mapa abierta sin sesión** (por ejemplo, alguien pega la URL con `?mapa`). Muestra el login, no una pantalla en blanco. Lo prueba Task 4.

---

### Task 1: Datos nuevos del pedido en core

**Files:**
- Modify: `packages/core/src/types.ts`, `packages/core/src/order.ts`, `packages/core/src/order.test.ts`.
- Modify: cada fixture o literal de `Order` que deje de compilar. Están en los `*.test.ts(x)` de core, server y console que construyen pedidos, y en el literal de `apps/server/src/routes/orders.ts`. Encontralos con `grep -rln "everManual" apps packages --include=*.ts --include=*.tsx`.

**Interfaces:**
- Produces:
  - En `Order`: `distanceM: number | null; startedAt: Date | null; createdByName: string | null`.
  - En `OrderEvent`: la variante `offer` pasa a `{ type: 'offer'; driverId: string; deadline: Date; distanceM: number | null }`.

- [ ] **Step 1: Failing tests en `order.test.ts`:**
  - `applyEvent` con `offer` y `distanceM: 1250` → `distanceM === 1250`.
  - Reoferta: después de `reject` y otro `offer` con `distanceM: 300` → `300`.
  - `start_route` → `startedAt` igual al `now` pasado.
  - `distanceM` y `startedAt` se mantienen en `pickup` y en `finish`.
- [ ] **Step 2: Run** `corepack pnpm --filter @central/core test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Agregá los campos al tipo.
  - En `applyEvent`: `offer` copia `ev.distanceM`; `start_route` fija `startedAt: now`.
  - En los literales y fixtures existentes poné los tres campos en `null`. En el alta de `routes/orders.ts` también `null` por ahora (Task 2 lo completa).
  - Cada llamada existente que arma un evento `offer` pasa `distanceM: null` por ahora.
- [ ] **Step 4: Run** `corepack pnpm -r typecheck` y los tests de core. Expected: PASS y typecheck limpio en todos los paquetes.
- [ ] **Step 5: Commit** `feat(core): distancia, salida y operador en el pedido`.

### Task 2: Servidor: guardar y calcular

**Files:**
- Create: `apps/server/src/migrations/004_order_parity.sql`.
- Modify:
  - `apps/server/src/repos/orders.ts`
  - `apps/server/src/eta.ts`
  - `apps/server/src/dispatcher.ts`
  - `apps/server/src/routes/orders.ts`
  - `apps/server/src/repos/people.ts` (si hace falta una consulta del usuario por id)
- Tests: `apps/server/src/eta.test.ts` (o el test existente de `createOsrmEta`), `dispatcher.test.ts`, `routes/orders.test.ts`, `repos/orders.test.ts`.

**Interfaces:**
- Consumes: Task 1.
- Produces: `EtaProvider.etas(...)` devuelve `{ etaSec: Map<string, number>; distM?: Map<string, number>; degraded: boolean }`.
  - `distM` sólo viene cuando OSRM respondió.
  - Los fakes de tests pueden omitirlo.

- [ ] **Step 1: Failing tests:**
  - **ETA.** Con un fetch falso que responde `{code:'Ok', durations:[[120]], distances:[[1250]]}`:
    - devuelve `distM.get(id) === 1250`;
    - la URL pedida incluye `annotations=duration,distance`;
    - con fetch que falla: `degraded: true` y sin `distM`.
  - **Despacho automático.** Con un ETA falso que devuelve `distM` = `{a: 900}`, el pedido ofrecido a `a` queda con `distanceM === 900` (en la base y en el mensaje `order` a operadores).
  - **Asignación manual.** Con el móvil con posición, `distanceM` sale de una consulta ETA para ese único móvil. Con ETA `degraded`, queda `null`.
  - **Paso `start_route`.** Deja `startedAt` guardado: `getOrder(...).startedAt` no es null.
  - **Alta.** `POST /orders` hecho por el operador `op1` guarda y devuelve `createdByName: 'op1'`.
- [ ] **Step 2: Run** `corepack pnpm --filter @central/server test`. Expected: FAIL en los nuevos tests.
- [ ] **Step 3: Implement.**
  - **Migración:** `alter table orders add column distance_m integer, add column started_at timestamptz, add column created_by_name text;`
  - **Repo:** `toOrder` mapea los 3 campos. `insertOrder` guarda `created_by_name`. `transitionOrder` actualiza `distance_m` y `started_at`.
  - **`eta.ts`:** pide `annotations=duration,distance` y llena `distM` desde `distances`. La distancia se redondea a metro entero.
  - **`dispatcher.ts`:**
    - `offer(order, driverId, cfg, actor, distM?: Map<string, number>)`.
    - `doDispatch` le pasa el `distM` que ya obtuvo, o `undefined` si vino `degraded`.
    - Los demás caminos (asignación manual, confirmación de fila) no pasan mapa. Entonces `offer` consulta `eta.etas([{ id: driverId, pos }], order.pickup)` si el móvil tiene `lastFix`, y usa `distM` sólo si no vino `degraded`.
    - El evento lleva `distanceM`: el valor o `null`.
  - **`routes/orders.ts`:** `createdByName` = usuario del operador autenticado (`req.auth!.subjectId` → `select username from operators where id = …`).
- [ ] **Step 4: Run** los tests del servidor y `corepack pnpm --filter @central/server typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): distancia por calle, hora de salida y operador del pedido`.

### Task 3: Consola: columnas y operadora en la barra

**Files:**
- Modify: `apps/console/src/Orders.tsx`, `apps/console/src/StatusBar.tsx`, `apps/console/src/api.ts`, `apps/console/src/time.ts`.
- Tests: `Orders.test.tsx`, `StatusBar.test.tsx`, `time.test.ts`, `api.test.ts`.

**Interfaces:**
- Consumes: `Wire<Order>` con `distanceM: number | null`, `startedAt: string | null` y `createdByName: string | null`.
- Produces:
  - `km(m: number | null): string` en `time.ts`: `1250` → `"1,3 km"`, `null` → `""`.
  - `session()` devuelve también `username: string`. `login` lo guarda en `sessionStorage` con la clave `central.user`, y `logout` lo borra.

- [ ] **Step 1: Failing tests:**
  - `km(1250) === '1,3 km'`, `km(800) === '0,8 km'`, `km(null) === ''`.
  - La tabla de activos tiene los encabezados `Distancia`, `Salida` y `Operador`.
  - Una fila con `distanceM: 1250`, `startedAt` 14:05 y `createdByName: 'ana'` muestra `1,3 km`, `14:05` y `ana`.
  - La tabla manual tiene `Operador` pero no `Distancia` ni `Salida`.
  - `StatusBar` con sesión del usuario `ana` muestra `Operadora: ana`.
  - Después de `login('ana', …)`, `session().username === 'ana'`.
- [ ] **Step 2: Run** `corepack pnpm --filter @central/console test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - En la tabla de activos, las columnas nuevas van después de Móvil: Distancia, Salida y Operador. En la manual, Operador va después de Obs.
  - Actualizá el `colSpan` de la fila de detalle: manual 7, activos 11.
- [ ] **Step 4: Run** los tests y `corepack pnpm --filter @central/console typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(console): columnas distancia, salida y operador; operadora en la barra`.

### Task 4: Consola: casita, línea y mapa en otra ventana

**Files:**
- Modify: `apps/console/src/MapView.tsx`, `apps/console/src/App.tsx`, `apps/console/src/styles.css`.
- Create: `apps/console/src/MapOnly.tsx` y `apps/console/src/MapView.test.tsx`.
- Tests: `MapView.test.tsx`, `App.test.tsx`.

**Interfaces:**
- Consumes: `useLive()` y `session()` (Task 3), además de `Live`.
- Produces: `MapOnly()`, el componente de la página "solo mapa".

- [ ] **Step 1: Failing tests:**
  - **Casita.** `MapView` con un pedido `manual` en la dirección "Dante Alighieri 1320" renderiza un marcador casita (`.order-house`) con el texto de la dirección visible.
  - **Línea.**
    - Con un pedido `assigned` y su móvil con `lastFix`, hay una línea (`.movil-line`).
    - Con el pedido en `on_board`, no hay línea.
    - Con el pedido `assigned` y su móvil sin `lastFix`, no hay línea y no hay error.
  - **App.** Con sesión, hay un botón "Abrir mapa en otra ventana" que llama `window.open('/?mapa', 'central-mapa')`.
  - **Solo mapa.** Con `?mapa` en la URL y sesión, se ve sólo el mapa: no hay formulario de pedidos. Con `?mapa` y sin sesión, se ve el login.
- [ ] **Step 2: Run** `corepack pnpm --filter @central/console test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - **Casita:** `L.divIcon` con `className: 'order-house'` y un SVG o emoji de casa. Color verde `#16a34a` si es `manual` y gris `#6b7280` si no. La dirección va como `Tooltip permanent`.
  - **Línea:** `Polyline` recta de `lastFix.pos` del móvil `o.driverId` a `o.pickup`, con `className: 'movil-line'`, azul `#2563eb` punteada.
  - **App:** si `new URLSearchParams(location.search).has('mapa')` y hay sesión, renderiza `<MapOnly/>`: `useLive` más `MapView` a pantalla completa, sin seleccionar puntos.
  - **Sesión en la otra ventana:** `window.open` de mismo origen copia `sessionStorage`, así que la otra ventana hereda la sesión.
- [ ] **Step 4: Run** los tests y el typecheck. Expected: PASS.
- [ ] **Step 5: Commit** `feat(console): casita y línea en el mapa, y mapa en otra ventana`.
