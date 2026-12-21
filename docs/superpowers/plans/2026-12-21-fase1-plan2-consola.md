# Fase 1 · Plan 2 — Consola web del operador · Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Una consola web liviana (React) con la que un operador carga pedidos, ve móviles y pedidos en vivo sobre el mapa de San Francisco, despacha a mano, sanciona, se comunica por texto/audio y cierra el turno, contra el servidor del Plan 1.

**Architecture:** Nuevo paquete `apps/console` (Vite + React + TypeScript). Todo el estado en vivo sale de un reducer puro que aplica los mensajes `ToOperator` del WebSocket `/ws` (snapshot completo al conectar y al reconectar). Las acciones van por la API HTTP existente a través de un único cliente `api.ts`. En desarrollo Vite hace de proxy: `/api/*` → `http://localhost:3000/*` (incluido el WebSocket). El servidor suma sólo lo que la consola necesita: historial de un pedido, candidatos por tiempo de llegada, alta idempotente de pedido, zona de la central legible por operadores y pedidos sin chofer en el cierre.

**Tech Stack:** Vite 6, React 18, TypeScript strict, Leaflet 1.9 + react-leaflet 4 (tiles OpenStreetMap), Vitest 2 + jsdom + @testing-library/react + @testing-library/user-event. Servidor: Fastify 5 + `postgres` (ya existentes).

**Spec:** `docs/superpowers/specs/2026-12-20-remiseria-fase1-design.md` (secciones 5.1, 5.5–5.9, 5.11, 5.13, 6). Plan anterior: `docs/superpowers/plans/2026-12-20-fase1-plan1-nucleo-servidor.md`.

## Global Constraints

- Todo es **simulación**: nada se despliega en la central ni en teléfonos. La consola se prueba contra el servidor local + simulador.
- pnpm siempre como `corepack pnpm`; tests de todo el repo: `corepack pnpm -r --workspace-concurrency=1 test`. Node ≥ 22, ESM, TypeScript strict.
- Textos de la interfaz **en español rioplatense** ("Cargar pedido", "Sin conexión", "¿El móvil X sigue en la central?").
- **Colores de móviles (los actuales de la remisería):** disponible = amarillo `#facc15`; sin señal = amarillo con punto negro en el centro; ocupado = azul `#2563eb`; desconectado = blanco `#ffffff` con borde gris; sancionado (decisión del diseñador) = el color de su estado con borde rojo `#dc2626` de 4 px. Pedidos en despacho manual = verde `#16a34a`.
- **Un pedido activo nunca desaparece de la vista** (`scheduled|pending|offered|manual|assigned|en_route|on_board`). Los mensajes `order` se aplican **por id (upsert, último mensaje gana)**: el operador recibe el mismo pedido al insertarse y otra vez al despacharse; el snapshot de cada reconexión corrige cualquier desorden.
- Corte de internet: banner visible "Sin conexión — reconectando…"; el WebSocket se reconecta solo (espera 1 s, 2 s, 4 s… tope 10 s) y al reconectar el `snapshot` **reemplaza** todo el estado en vivo. Un pedido que se estaba cargando no se pierde: se reenvía al volver con el **mismo `id`** (alta idempotente).
- Las fechas llegan por JSON como strings ISO: la consola usa `Wire<T>` (Date → string) y nunca asume `Date`.
- Token de operador en `sessionStorage` (`central.token`, `central.role`); un 401 de cualquier llamada vuelve al login.
- El audio se pide con `Authorization: Bearer` (no sirve `<audio src>` directo): `fetch` → `Blob` → `URL.createObjectURL`. Un audio que falla muestra "Reintentar".
- Tiles: `https://tile.openstreetmap.org/{z}/{x}/{y}.png` con atribución "© OpenStreetMap". Centro del mapa: `-31.43, -62.08`, zoom 14.
- Sin dependencias nuevas fuera de la lista de Tech Stack.

## Review Focus

1. **Pedido duplicado al reconectar**: el POST de alta llegó, la respuesta se perdió y la consola reintenta → tiene que quedar **un** pedido (tests en Task 1 y Task 5).
2. **Snapshot después de un corte**: un pedido que se finalizó o canceló durante el corte tiene que desaparecer de la lista activa al reconectar, no quedar colgado (test en Task 3).
3. **Mismo pedido recibido dos veces** (alta y despacho): no se duplica en la lista y queda el último estado (test en Task 3).
4. **Dirección no encontrada**: lugares y geocodificador vacíos o caídos → el operador marca el punto con un clic en el mapa y el pedido se carga igual (test en Task 5).
5. **Alarma de la lista manual**: la alarma visual está mientras haya al menos un pedido `manual` y se apaga sola cuando la lista queda vacía; nunca depende del sonido, que el navegador puede bloquear hasta la primera interacción (test en Task 6).

---

## File Structure

```
apps/server/src/
  routes/orders.ts            (mod) GET /orders/:id/events, GET /orders/:id/candidates, POST /orders con id opcional
  routes/admin.ts             (mod) GET /central-zone para operadores
  repos/orders.ts             (mod) orderEvents()
packages/core/src/shift.ts    (mod) ShiftSummary.stillManual
apps/console/
  package.json, tsconfig.json, vite.config.ts, index.html
  src/main.tsx                 arranque
  src/App.tsx                  login ↔ consola, layout, banner de conexión
  src/api.ts                   cliente HTTP + token + Wire<T>
  src/live.ts                  reducer puro de ToOperator
  src/useLive.ts               WebSocket con reconexión + estado de conexión
  src/movilStatus.ts           estado visual de un móvil
  src/MapView.tsx              mapa, móviles, pedidos, zona de la central, clic para marcar punto
  src/OrderForm.tsx            carga de pedidos (+ reenvío sin conexión)
  src/Orders.tsx               lista manual con alarma + activos + asignar/cancelar/historial
  src/QueueConfirm.tsx         "¿El móvil X sigue en la central?"
  src/Messages.tsx             texto + audio
  src/Sanctions.tsx            sancionar / levantar
  src/Shift.tsx                último cierre + cerrar turno
  src/Admin.tsx                choferes, autos, lugares, parámetros (sólo rol admin)
  src/*.test.ts(x)             tests junto a cada archivo
```

---

### Task 1: Lo que la consola necesita del servidor

**Files:**
- Modify: `apps/server/src/routes/orders.ts`, `apps/server/src/repos/orders.ts`, `apps/server/src/routes/admin.ts`, `packages/core/src/shift.ts`
- Test: `apps/server/src/routes/orders.test.ts`, `apps/server/src/routes/admin.test.ts`, `packages/core/src/shift.test.ts`

**Interfaces:**
- Consumes: `eligible(order, moviles, sanctions, now, cfg)` de `@central/core`; `app.fleet`, `app.deps.eta.etas(from, to)`, `activeSanctions(sql, now)`, `app.getConfig()`.
- Produces (HTTP, operador o admin autenticado):
  - `GET /orders/:id/events` → `200 { at: string; event: OrderEvent; actor: string }[]` ordenado por `at` asc; `404 {error:'not_found'}`.
  - `GET /orders/:id/candidates` → `200 { candidates: { driverId: string; label: string; etaSec: number | null }[]; degraded: boolean }` — móviles de `eligible(...)` (con señal), ordenados por `etaSec` asc, los `null` al final. `404` si no existe el pedido.
  - `GET /central-zone` → `200 { centralZone: LatLon[] }` (de `app.getConfig()`).
  - `POST /orders` acepta `id?: string` (`format: 'uuid'`). Si ya existe un pedido con ese id → `200` con el pedido existente, sin insertar, sin despachar, sin push. Sin `id` o id nuevo → comportamiento actual (`201`).
  - `ShiftSummary.stillManual: number` = cantidad de pedidos de la lista recibida con `status === 'manual'`.

- [ ] **Step 1: Tests que fallan** (usar los helpers que ya usa cada archivo para crear app, operador y token):
  - `'GET /orders/:id/events devuelve el historial en orden'` → crear pedido; el primer `event.type` es `'created'` y `at` es no decreciente; id inexistente → 404.
  - `'GET /orders/:id/candidates ordena por ETA y excluye ocupados'` → 3 móviles libres con ETA fake 300/100/200 y uno `busy`; pedido sin filtros ⇒ `candidates.map(c => c.etaSec)` es `[100, 200, 300]`.
  - `'POST /orders con el mismo id dos veces crea un solo pedido'` → primero 201, segundo 200; `count(*)` de ese id = 1; un solo dispatch.
  - `'GET /central-zone responde a operadores'` (en `admin.test.ts`).
  - `'stillManual cuenta pedidos en manual'` (en `shift.test.ts`) → 2 `manual` + 1 `finished` ⇒ `2`.
- [ ] **Step 2:** `corepack pnpm --filter @central/server test` y `corepack pnpm --filter @central/core test` → FAIL en los nuevos.
- [ ] **Step 3:** Implementar. `orderEvents(sql, id)` = `select at, event, actor from order_events where order_id = $1 order by at, id`. Candidatos: móviles de `app.fleet`, filtrados con `eligible`, `etas` desde `lastFix.pos`; sin `lastFix` ⇒ `etaSec: null`. `label` = el mismo que el hub usa en `MovilView`.
- [ ] **Step 4:** Mismos comandos → PASS, sin regresiones.
- [ ] **Step 5: Commit** `feat(server): historial, candidatos por ETA, alta idempotente, zona para operadores y sin chofer en el cierre`

---

### Task 2: Paquete de la consola, cliente HTTP y login

**Files:**
- Create: `apps/console/{package.json,tsconfig.json,vite.config.ts,index.html}`, `src/main.tsx`, `src/App.tsx`, `src/api.ts`
- Test: `apps/console/src/api.test.ts`, `apps/console/src/App.test.tsx`

**Interfaces:**
- Produces:
  - `type Wire<T>` — mismo shape que `T` con cada `Date` (también `Date | null`) reemplazada por `string`, recursivo en objetos y arrays.
  - `class ApiError extends Error { status: number; code: string }` (`code` = `body.error` o `'http_<status>'`).
  - `class Offline extends Error` — cuando `fetch` rechaza (sin red).
  - `api<T>(method: 'GET'|'POST'|'PUT'|'DELETE', path: string, body?: unknown, init?: { rawBody?: Blob; contentType?: string }): Promise<T>` — antepone `/api`, agrega `Authorization: Bearer <token>`, JSON por defecto; 401 → `logout()` y lanza `ApiError`.
  - `login(username, password): Promise<{ role: 'operator' | 'admin' }>` (POST `/auth/operator/login`, guarda token y rol); `logout(): void` (POST `/auth/logout` best-effort, borra storage, emite `window` event `'central:logout'`); `session(): { token: string; role: string } | null`.
- `package.json`: nombre `@central/console`, scripts `dev` (`vite`), `build` (`vite build`), `test` (`vitest run`), `typecheck` (`tsc --noEmit`); `@central/core: workspace:*` usado **sólo con `import type`**.
- `vite.config.ts`: `server.proxy['/api'] = { target: 'http://localhost:3000', ws: true, rewrite: p => p.replace(/^\/api/, '') }`; `test.environment = 'jsdom'`.

- [ ] **Step 1: Tests que fallan**
  - `api.test.ts` (fetch mockeado con `vi.stubGlobal`): `'manda bearer y parsea JSON'`; `'401 borra la sesión y emite central:logout'`; `'fetch rechazado lanza Offline'`; `'4xx lanza ApiError con code del body'` (`{error:'outside_city'}` ⇒ `code === 'outside_city'`).
  - `App.test.tsx`: `'sin sesión muestra el login; credenciales malas muestran "Usuario o contraseña incorrectos"'`; `'login correcto muestra la consola'` (en esta tarea la consola puede ser un placeholder con el título "Central").
- [ ] **Step 2:** `corepack pnpm install` y `corepack pnpm --filter @central/console test` → FAIL.
- [ ] **Step 3:** Implementar. `App` escucha `'central:logout'` para volver al login.
- [ ] **Step 4:** Tests → PASS; `corepack pnpm --filter @central/console typecheck` limpio.
- [ ] **Step 5: Commit** `feat(console): paquete, cliente HTTP y login de operador`

---

### Task 3: Estado en vivo (reducer + WebSocket con reconexión)

**Files:**
- Create: `apps/console/src/live.ts`, `apps/console/src/useLive.ts`
- Test: `apps/console/src/live.test.ts`, `apps/console/src/useLive.test.tsx`

**Interfaces:**
- Consumes: `ToOperator`, `MovilView`, `Order`, `QueueEntry`, `Sanction`, `MessageView` (tipos de `@central/core`), `Wire<T>`, `session()`, `logout()`.
- Produces:
  - `interface Live { moviles: Record<string, Wire<MovilView>>; orders: Record<string, Wire<Order>>; queue: Wire<QueueEntry>[]; sanctions: Record<string, Wire<Sanction>>; messages: MessageView[]; queueConfirm: { orderId: string; driverId: string } | null; warnings: string[] }`
  - `const EMPTY: Live`
  - `apply(s: Live, m: Wire<ToOperator>): Live` — puro. `snapshot` reemplaza moviles/orders/queue/sanctions (conserva `messages`); `order` upsert por id y **borra** si `finished` o `cancelled`; `movil` upsert; `movil_gone` borra; `queue` reemplaza; `sanction` upsert y borra si `liftedAt` no es null; `message` agrega al final (máx. 200, descarta los más viejos); `queue_confirm` setea `queueConfirm`; `warning` agrega (máx. 5).
  - `clearQueueConfirm(s: Live): Live`
  - `useLive(): { live: Live; status: 'connecting' | 'online' | 'offline'; dispatchLocal(fn: (s: Live) => Live): void }` — abre `ws(s)://<host>/api/ws?token=…`; en `close` con código 4401 → `logout()`; otro cierre → `offline` y reintenta tras `min(1000 * 2^n, 10000)` ms; `n` vuelve a 0 al recibir `snapshot`, que además pone `online`.

- [ ] **Step 1: Tests que fallan**
  - `live.test.ts`: `'order repetido no duplica'` (A `pending` y luego A `offered` ⇒ una sola clave, estado `offered`); `'order finished sale de la lista'`; `'snapshot tras corte reemplaza: el pedido finalizado durante el corte desaparece'` (estado con A y B; snapshot sólo con B ⇒ sólo B); `'sanción levantada se borra'`; `'mensajes se limitan a 200'`.
  - `useLive.test.tsx` (WebSocket falso con `vi.stubGlobal`, timers falsos): `'cierre inesperado → offline y reconecta a 1 s, luego 2 s'`; `'4401 hace logout'`; `'snapshot pone online'`.
- [ ] **Step 2:** `corepack pnpm --filter @central/console test` → FAIL en los nuevos.
- [ ] **Step 3:** Implementar; `useLive` usa `useReducer` con `apply`.
- [ ] **Step 4:** → PASS.
- [ ] **Step 5: Commit** `feat(console): estado en vivo por WebSocket con reconexión`

---

### Task 4: Mapa en vivo

**Files:**
- Create: `apps/console/src/movilStatus.ts`, `apps/console/src/MapView.tsx`
- Modify: `apps/console/src/App.tsx` (layout: mapa a la izquierda ~60 %, paneles a la derecha; banner de conexión arriba), `apps/console/src/main.tsx` (importa `leaflet/dist/leaflet.css`)
- Test: `apps/console/src/movilStatus.test.ts`

**Interfaces:**
- Consumes: `Live`, `useLive().status`, `GET /central-zone` (Task 1).
- Produces:
  - `type MovilLook = 'free' | 'no_signal' | 'busy' | 'offline'`
  - `movilLook(m: Wire<MovilView>): { look: MovilLook; sanctioned: boolean }` — `!connected` ⇒ `offline`; si no, `!signal` ⇒ `no_signal`; si no, `state === 'busy'` ⇒ `busy`; si no `free`.
  - `<MapView live onPick?: (p: LatLon) => void; pick?: LatLon | null />` — un `CircleMarker` por móvil con `lastFix` (colores de Global Constraints; `no_signal` = relleno amarillo + un `CircleMarker` negro chico encima; sancionado = borde rojo 4 px), tooltip con `label`; un marcador por pedido activo (verde si `manual`, gris si no) con tooltip `address`; polígono de la zona de la central; si hay `onPick`, un clic llama `onPick` y se muestra un marcador en `pick`.
  - Banner: `offline` ⇒ franja roja fija "Sin conexión — reconectando…"; `connecting` ⇒ franja gris "Conectando…".

- [ ] **Step 1: Tests que fallan** (`movilStatus.test.ts`): desconectado ⇒ `offline` aunque esté `busy`; conectado sin señal ⇒ `no_signal`; ocupado con señal ⇒ `busy`; libre ⇒ `free`; `sanctioned` se propaga.
- [ ] **Step 2:** → FAIL.
- [ ] **Step 3:** Implementar. `MapView` no lleva test unitario (Leaflet no renderiza en jsdom); se verifica en Task 10.
- [ ] **Step 4:** → PASS; typecheck limpio.
- [ ] **Step 5: Commit** `feat(console): mapa en vivo con los colores de estado de los móviles`

---

### Task 5: Carga de pedidos

**Files:**
- Create: `apps/console/src/OrderForm.tsx`
- Modify: `apps/console/src/App.tsx` (formulario arriba del panel derecho; conecta `onPick`/`pick` con el mapa)
- Test: `apps/console/src/OrderForm.test.tsx`

**Interfaces:**
- Consumes: `api`, `Offline`, `ApiError`; `GET /places?q=`, `GET /geocode?q=`, `GET /suggest/phone/:phone` (shapes exactos en `apps/server/src/geocode.ts` y `routes/orders.ts`), `POST /orders`.
- Produces: `<OrderForm pick: LatLon | null; onPickRequest(): void; onPickClear(): void; online: boolean />`.
- Campos (spec 5.1): teléfono (al salir del campo con ≥ 6 dígitos, lista "Direcciones anteriores" clickeable); dirección con botón "Buscar" (primero lugares, después geocodificador; cada resultado clickeable fija `address` + `pickup`); "Marcar en el mapa" (usa `pick`); observación; filtros (Transferencia, Baúl, VIP, Chofer mujer, Aire acondicionado, Débito, Sin GNC, Silla de ruedas, Emite ticket); pago (Efectivo, Transferencia, Débito, QR, Cuenta empresa, ART); "Cobrado por adelantado"; canal (Presencial, WhatsApp, Teléfono, Otro; por defecto Teléfono); "Programar" (`datetime-local`, opcional).
- Envío: `id = crypto.randomUUID()` **una vez por borrador**. "Cargar pedido" deshabilitado sin dirección o sin punto. 200/201 ⇒ limpia y genera id nuevo. `Offline` o `!online` ⇒ el borrador va a `localStorage['central.outbox']` con su id, aviso "Sin conexión: se enviará al volver", y se reenvía solo cuando `online` pasa a `true` (mismo id). `ApiError` `outside_city` ⇒ "El punto está fuera de San Francisco"; otros ⇒ mensaje con el código.

- [ ] **Step 1: Tests que fallan** (api mockeado):
  - `'dirección no encontrada: con un punto marcado se carga igual'` → `/places` y `/geocode` ⇒ `[]`; `pick` dado ⇒ POST con `pickup === pick`.
  - `'sin red guarda en outbox y reenvía con el mismo id al volver'` → primer POST lanza `Offline`; rerender con `online: true` ⇒ segundo POST con el **mismo** `id`; outbox vacío después.
  - `'teléfono sugiere direcciones anteriores'` → click en la sugerencia fija la dirección.
  - `'botón deshabilitado sin punto'`.
- [ ] **Step 2:** → FAIL. **Step 3:** Implementar. **Step 4:** → PASS.
- [ ] **Step 5: Commit** `feat(console): carga de pedidos con lugares, teléfono, mapa y reenvío sin conexión`

---

### Task 6: Listas de pedidos, despacho manual y confirmación de fila

**Files:**
- Create: `apps/console/src/Orders.tsx`, `apps/console/src/QueueConfirm.tsx`
- Modify: `apps/console/src/App.tsx`
- Test: `apps/console/src/Orders.test.tsx`, `apps/console/src/QueueConfirm.test.tsx`

**Interfaces:**
- Consumes: `Live`, `dispatchLocal`, `clearQueueConfirm`, endpoints de Task 1, `POST /orders/:id/assign {driverId}`, `POST /orders/:id/cancel {reason}`, `POST /orders/:id/queue-confirm {driverId, present}`.
- Produces:
  - `waitLabel(createdAt: string, now: Date): string` — `"m:ss"` bajo una hora, `"h:mm:ss"` desde una hora.
  - `<Orders live now: Date />`: sección **"Despacho manual"** arriba (pedidos `manual`, fondo verde, el más viejo primero, espera con `waitLabel`) con botones "Asignar" (candidatos de `/candidates`: `label` + ETA en minutos redondeados o "sin ETA"; si `degraded`, nota "ETA aproximada"), "Cancelar" (motivo obligatorio) e "Historial" (eventos con hora `HH:MM:SS` y tipo en español: Creado, Despachado, Ofrecido, Aceptado, Rechazado, A manual, En camino, Con pasajero, Finalizado, Cancelado); debajo **"Activos"** (el resto de estados no terminales, con estado en español, móvil asignado y "Cancelar"/"Historial"). Los programados muestran su hora.
  - Alarma: con ≥ 1 `manual`, el título "Despacho manual" lleva la clase `alarma` (parpadeo CSS) y suena un beep (Web Audio, 880 Hz, 200 ms) cada 5 s si el navegador lo permite; sin `manual`, ambos paran. "Silenciar 2 min" corta sólo el sonido.
  - `<QueueConfirm live />`: si `live.queueConfirm`, modal "¿El móvil <label> sigue en la central?" con "Sí"/"No" ⇒ POST queue-confirm con `present` ⇒ `dispatchLocal(clearQueueConfirm)`.

- [ ] **Step 1: Tests que fallan**
  - `'waitLabel'`: 65 s ⇒ `"1:05"`; 3725 s ⇒ `"1:02:05"`.
  - `'manual arriba, el más viejo primero, con alarma'` → dos `manual` y un `en_route` ⇒ orden correcto y clase `alarma`; sin `manual` ⇒ sin la clase.
  - `'asignar muestra candidatos ordenados y postea el elegido'`.
  - `'cancelar exige motivo'` → sin motivo no hay POST.
  - `QueueConfirm`: `'No postea present:false y cierra el modal'`.
- [ ] **Step 2:** → FAIL. **Step 3:** Implementar; errores de `AudioContext` se ignoran (la alarma visual cubre). **Step 4:** → PASS.
- [ ] **Step 5: Commit** `feat(console): lista manual con alarma, asignación por ETA, cancelación, historial y confirmación de fila`

---

### Task 7: Mensajería texto y audio

**Files:**
- Create: `apps/console/src/Messages.tsx`
- Modify: `apps/console/src/App.tsx`
- Test: `apps/console/src/Messages.test.tsx`

**Interfaces:**
- Consumes: `Live.messages`, `Live.moviles`, `GET /messages?since=` (al montar: últimas 12 h, mezcladas con `live.messages` sin duplicar por `id`), `POST /messages {to, text}`, `POST /messages/audio?to=` (body `Blob`, content-type del grabador), `GET /audio/:id`.
- Produces: `<Messages live />`: destinatario ("Todos" = `all` + un item por móvil conectado con su `label`); texto + "Enviar"; "Grabar" / "Detener y enviar" (`MediaRecorder`, `audio/webm`); historial (más nuevo abajo) con remitente = `label` del móvil si `from` es un driverId conocido, si no "Central"; audios con "▶ Escuchar" (fetch con bearer ⇒ blob URL ⇒ `<audio controls autoplay>`) y "Reintentar" si falla. Sin `MediaRecorder` o sin permiso de micrófono ⇒ botón deshabilitado con título "Micrófono no disponible".

- [ ] **Step 1: Tests que fallan**: `'envía texto a un móvil'`; `'audio que falla muestra Reintentar y reintenta'`; `'historial no duplica un mensaje que llegó por HTTP y por WebSocket'`.
- [ ] **Step 2:** → FAIL. **Step 3:** Implementar. **Step 4:** → PASS.
- [ ] **Step 5: Commit** `feat(console): mensajería de texto y audio`

---

### Task 8: Sanciones y cierre de turno

**Files:**
- Create: `apps/console/src/Sanctions.tsx`, `apps/console/src/Shift.tsx`
- Modify: `apps/console/src/App.tsx`
- Test: `apps/console/src/Sanctions.test.tsx`, `apps/console/src/Shift.test.tsx`

**Interfaces:**
- Consumes: `Live.sanctions`, `Live.moviles`, `POST /sanctions {driverId, minutes, reason}`, `POST /sanctions/:id/lift`, `GET /shift/last` (`{ closure }`), `GET /shift/summary` (`{ from, to, summary }`), `POST /shift/close {lostItems, complaints, notes}`.
- Produces:
  - `<Sanctions live />`: activas (móvil, automática/manual, hasta `HH:MM`, motivo) con "Levantar"; formulario "Sancionar" (móvil, minutos 1–720, motivo **obligatorio**).
  - `<Shift />`: al abrir la consola, si hay último cierre, modal "Último cierre de turno" (fecha, resumen y los tres textos) con "Entendido". Botón "Cerrar turno" ⇒ resumen actual (Viajes automáticos, Viajes manuales, Cancelados, Sin chofer = `stillManual`, Programados pendientes con hora y dirección) + Objetos perdidos, Reclamos, Observaciones ⇒ "Confirmar cierre".

- [ ] **Step 1: Tests que fallan**: `'sancionar sin motivo no postea'`; `'levantar postea lift'`; `'al abrir muestra el último cierre'`; `'cerrar turno muestra Sin chofer y postea los tres textos'`.
- [ ] **Step 2:** → FAIL. **Step 3:** Implementar. **Step 4:** → PASS.
- [ ] **Step 5: Commit** `feat(console): sanciones manuales y cierre de turno`

---

### Task 9: Administración mínima (rol admin)

**Files:**
- Create: `apps/console/src/Admin.tsx`
- Modify: `apps/console/src/App.tsx` (pestaña "Administración" sólo con `role === 'admin'`)
- Test: `apps/console/src/Admin.test.tsx`, `apps/console/src/App.test.tsx`

**Interfaces:**
- Consumes: `GET/POST/PUT /admin/drivers`, `GET/POST/PUT /admin/vehicles`, `GET /places`, `POST/PUT/DELETE /admin/places`, `GET/PUT /admin/config` (bodies exactos en `apps/server/src/routes/admin.ts`), `MapView` con `onPick`.
- Produces: `<Admin />` con **Choferes** (usuario, nombre, contraseña al crear o "Nueva contraseña" opcional al editar, atributos del chofer, autos habilitados, activo), **Autos** (patente, etiqueta, atributos, activo), **Lugares** (nombre, dirección, punto marcado en el mapa), **Parámetros** (segundos de oferta, minutos de anticipación de programados, segundos hasta "sin señal", umbral/ventana/duración de sanción automática; zona de la central marcando 4 puntos en el mapa). 409 ⇒ "Ya existe".

- [ ] **Step 1: Tests que fallan**: `'crear chofer postea usuario, nombre, contraseña y autos'`; `'409 muestra Ya existe'`; `'guardar parámetros hace PUT /admin/config sólo con los campos cambiados'`; `'operador no ve la pestaña Administración'`.
- [ ] **Step 2:** → FAIL. **Step 3:** Implementar. **Step 4:** → PASS.
- [ ] **Step 5: Commit** `feat(console): administración de choferes, autos, lugares y parámetros`

---

### Task 10: Verificación con el simulador y README

**Files:**
- Modify: `README.md` (sección "Consola" y enlace a este plan)

- [ ] **Step 1:** `docker compose up -d`, servidor (`corepack pnpm --filter @central/server dev`), simulador (`--drivers 10 --profile busy`) y `corepack pnpm --filter @central/console dev`; abrir `http://localhost:5173`.
- [ ] **Step 2:** Recorrido con captura de pantalla de cada punto (Playwright): login; móviles moviéndose con sus colores; pedido por lugar precargado y otro marcando el punto en el mapa; un pedido con un filtro que ningún móvil cumple cae en "Despacho manual" con alarma; asignarlo desde candidatos; ver su historial; texto a "Todos"; sancionar y levantar; cerrar turno y, al recargar, ver el último cierre.
- [ ] **Step 3:** Corte simulado: detener el servidor 15 s ⇒ banner "Sin conexión"; cargar un pedido durante el corte ⇒ queda en espera; levantar el servidor ⇒ el banner desaparece, el snapshot repone el mapa y el pedido existe **una sola vez** (`select count(*) from orders where id = '<id>'` = 1).
- [ ] **Step 4:** README: cómo levantar la consola; que el proxy `/api` es sólo de desarrollo (servirla en producción queda para la etapa de salida a turnos reales).
- [ ] **Step 5:** `corepack pnpm -r --workspace-concurrency=1 test` y `corepack pnpm -r typecheck` → verde.
- [ ] **Step 6: Commit** `docs: cómo correr la consola contra el simulador`
