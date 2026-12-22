# Paridad AirTrack — Grupo 2 (carga de pedido) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que el formulario de carga tenga calle y número separados, una nota fija por cliente, prioridad y cantidad de móviles.

**Architecture:**
- **Prioridad:** es el único dato nuevo del pedido. Va como `priority` en `Order` (core), en la columna `orders.priority` y en `POST /orders`.
- **Nota fija:** es una tabla aparte, `client_notes`, con dos rutas de operador.
- **Calle/número y cantidad:** se resuelven sólo en la consola. Se arma `address = "Calle Número"`, y para N móviles se hacen N altas idempotentes.

**Tech Stack:** Node 24, TypeScript strict, ESM, Fastify 5, `postgres` (SQL plano), React 18, Vitest 2, pnpm (siempre `corepack pnpm`).

**Spec:** `docs/superpowers/specs/2026-12-22-paridad-grupo2-carga-pedido-design.md`

## Global Constraints

- Textos visibles en español. Etiquetas exactas:
  - "Calle", "Número", "Nota fija del cliente", "Prioridad", "Cantidad de móviles";
  - la marca en tablas es "PRIORIDAD";
  - el sufijo de la observación es "(móvil k de N)".
- `address` = `` `${calle.trim()} ${numero.trim()}`.trim() ``.
- La observación final es `[nota, observación, sufijo].filter(Boolean).join(' · ')`, sin partes vacías.
- Cantidad: un entero de 1 a 5, con 1 por defecto.
- Nota: hasta 500 caracteres. El teléfono se normaliza a dígitos (`replace(/\D/g, '')`). Una nota vacía o en blanco borra la nota guardada.
- `priority` tiene `false` por defecto, en la base y en la API.
- Reglas de `AGENTS.md`:
  - SQL sólo en `apps/server/src/repos`;
  - la consola llega al servidor sólo por `api.ts`;
  - `import type` desde core en la consola;
  - estilos nuevos como clases en `styles.css`;
  - datos personales fuera de los logs.

## Review Focus

1. **Teléfono vacío o con menos de 6 dígitos.** No se consulta ni se guarda la nota, y el pedido se carga igual. Lo prueba Task 2.
2. **Sin conexión con cantidad 3.** Quedan 3 pedidos en la bandeja de salida, con ids distintos. Lo prueba Task 2.
3. **Falla al guardar la nota (`PUT`).** El pedido se carga igual y no queda bloqueado. Lo prueba Task 2.
4. **Pedido viejo sin `priority`.** Se lee como `false`. Lo prueba Task 1 (repo).
5. **Calle con número dentro y Número vacío** (por ejemplo, la etiqueta completa del buscador). `address` queda igual a la calle, sin espacio final. Lo prueba Task 2.

---

### Task 1: Prioridad y nota fija en core y servidor

**Files:**
- Create:
  - `apps/server/src/migrations/005_grupo2.sql`
  - `apps/server/src/repos/clients.ts`
  - `apps/server/src/routes/clients.ts`
  - `apps/server/src/routes/clients.test.ts`
- Modify:
  - `packages/core/src/types.ts`
  - `apps/server/src/repos/orders.ts`, para mapear y guardar `priority`, y ordenar los pendientes del tick con `order by priority desc, updated_at`.
  - `apps/server/src/routes/orders.ts`, para aceptar `priority` en el body.
  - El registro de rutas, donde se montan las demás (`app.ts`).
  - Cada literal o fixture de `Order` que deje de compilar. Agregá `priority: false`. Encontralos con `grep -rln "createdByName" apps packages`.
- Tests:
  - `routes/clients.test.ts`
  - `routes/orders.test.ts`
  - `repos/orders.test.ts`

**Interfaces:**
- Produces:
  - `Order.priority: boolean`.
  - `POST /orders` con body `priority?: boolean`.
  - `GET /clients/:phone/note` → `{ note: string | null }`.
  - `PUT /clients/:phone/note` con body `{ note: string }` (máximo 500) → `{ note: string | null }`.
  - Las dos rutas de nota son sólo para operadores.

- [ ] **Step 1: Failing tests**
  - `POST /orders` con `priority: true` devuelve y guarda `priority: true`. Sin el campo, `false`.
  - **Tick:** de dos pendientes viejos, primero se despacha el prioritario. Con `pendingOrdersBefore` o la función equivalente del repo, el prioritario sale primero aunque sea más nuevo.
  - **Repo:** un pedido insertado sin prioridad se lee con `priority === false`.
  - **Nota:**
    - `GET` de un teléfono sin nota → `{ note: null }`.
    - `PUT` con `{ note: 'Portón verde' }` y luego `GET` con el teléfono escrito con guiones (`3564-12 3456`) → `'Portón verde'`.
    - `PUT` con `{ note: '  ' }` borra la nota.
    - Sin token → 401.
    - Una nota de 501 caracteres → 400.
- [ ] **Step 2: Run** `corepack pnpm --filter @central/server test`. Expected: FAIL en los tests nuevos.
- [ ] **Step 3: Implement** con la migración del spec, literal. Los upserts del repo usan `insert ... on conflict (phone) do update`. `updated_by` es el `subjectId` del operador.
- [ ] **Step 4: Run** los tests del servidor, de core y `corepack pnpm -r typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): prioridad del pedido y nota fija por cliente`.

### Task 2: Formulario de carga en la consola

**Files:**
- Modify:
  - `apps/console/src/OrderForm.tsx`
  - `apps/console/src/Orders.tsx`, para ordenar por prioridad y mostrar la marca.
  - `apps/console/src/styles.css`
- Tests: `apps/console/src/OrderForm.test.tsx`, `apps/console/src/Orders.test.tsx`.

**Interfaces:**
- Consumes: lo que produce Task 1.

- [ ] **Step 1: Failing tests**
  - **Calle y número:**
    - Calle "Mitre" y Número "100", con el punto elegido, mandan `address: 'Mitre 100'`.
    - "Buscar" pide `/geocode?q=Mitre%20100`.
    - Calle "Bv. 25 de Mayo 1200" con Número vacío manda `address: 'Bv. 25 de Mayo 1200'`.
  - **Dirección anterior:** al elegir "Mitre 100", Calle queda "Mitre" y Número "100".
  - **Nota fija:**
    - Al salir de Teléfono con 6 dígitos o más, se pide `GET /clients/<dígitos>/note`. Si devuelve "Portón verde", el campo lo muestra.
    - Con la observación "con perro", el pedido manda `observation: 'Portón verde · con perro'`.
    - Si la nota cambió, antes del pedido se hace `PUT /clients/<dígitos>/note`. Si el `PUT` falla, el pedido se manda igual.
    - Sin teléfono no hay llamadas a `/clients`.
  - **Prioridad:** con la casilla marcada, el body lleva `priority: true`.
  - **Cantidad:**
    - Con 3 se hacen 3 `POST /orders` con ids distintos, y las observaciones terminan en "(móvil 1 de 3)", "(móvil 2 de 3)" y "(móvil 3 de 3)".
    - Sin conexión, la bandeja de salida (`central.outbox`) queda con 3 pedidos.
  - **Tablas:** un pedido con `priority: true` aparece primero en su tabla y muestra "PRIORIDAD".
- [ ] **Step 2: Run** `corepack pnpm --filter @central/console test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Para separar el número final usá `/^(.*\S)\s+(\d+)$/`.
  - Hacé el `PUT` de la nota sólo si cambió respecto de la que se leyó, y con `.catch` para que no bloquee.
  - La cantidad repite el armado del body con `crypto.randomUUID()` por pedido.
- [ ] **Step 4: Run** los tests y `corepack pnpm -r typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(console): calle y número, nota fija, prioridad y cantidad de móviles`.
