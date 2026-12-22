# App de choferes (Fase 1, Plan 3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** App React Native (Expo) para choferes:
- login persistente;
- LIBRE/OCUPADO;
- mapa con su posición y el viaje;
- ofertas con cuenta regresiva;
- flujo del viaje;
- mensajes y audios.

Todo contra el servidor del Plan 1, solo en simulación.

**Architecture:** Nuevo paquete `apps/driver` (Expo, TypeScript).
- **Lógica pura sin React Native, testeada con Vitest:**
  - `state.ts`: reducer;
  - `conn.ts`: WebSocket con reconexión;
  - `api.ts`: login y errores;
  - `serverUrl.ts`;
  - `rules.ts`: helpers puros.
- **Pantallas finas, verificadas a mano en Expo Go:**
  - `Login`;
  - `Home`, con mapa, estado y viaje;
  - `Offer`;
  - `Messages`.
- **Servidor, dos cambios:**
  - `GET /driver/me`, para recuperar el viaje y la sanción después de reiniciar la app;
  - guardar todas las posiciones (`fixes`) como respaldo, con rutas para consultar el recorrido de un viaje o de un chofer en un rango.

**Tech Stack:**
- Expo: el SDK más nuevo que soporte Expo Go del App Store. Se crea con `npx create-expo-app@latest` y se fijan las versiones que instale.
- Librerías: `expo-location`, `expo-secure-store`, `expo-audio`, `expo-file-system`, `expo-keep-awake`, `react-native-webview` con Leaflet 1.9 y tiles de OSM.
- Tests: Vitest 2.

**Spec:** `docs/superpowers/specs/2026-12-20-remiseria-fase1-design.md` (§5.10, §5.2, §5.9, §8)

## Global Constraints

- Todo en simulación. No se instala nada en teléfonos de choferes. Las pruebas son en el iPhone del usuario con Expo Go, por WiFi contra la Mac.
- El destino final es Android (APK). El APK queda fuera de este plan: se genera cuando se decida salir a turnos reales.
- Login: usuario y contraseña reales, con sesión persistente en el dispositivo. El token se guarda en `expo-secure-store`, nunca en AsyncStorage.
- Móvil = chofer + auto. Si el servidor responde `409 choose_vehicle`, el chofer elige el auto de la lista `vehicles`. Con un solo auto se elige solo (eso ya lo hace el servidor).
- Oferta: dirección, observación, programado/hora y forma de pago, con botones Aceptar y Rechazar y cuenta regresiva hasta `deadline`.
- Flujo del viaje: aceptado → en camino → con pasajero → finalizado. Se usan los mensajes `trip` del protocolo, con `step` `start_route`, `pickup` y `finish`.
- Sin navegación. La app muestra la dirección y el punto en su mapa; no abre Google Maps ni Waze.
- Indicador claro de conexión y reconexión automática, con backoff de 1 s, 2 s, 4 s… y tope de 10 s (igual que la consola).
- GPS en primer plano. Mientras haya sesión iniciada, la app mantiene el teléfono despierto (`expo-keep-awake`, activado en la raíz de la app), para conocer la posición de los choferes en todo momento. El GPS con la app cerrada o en segundo plano es posterior, según §8 del spec.
- Todas las posiciones que llegan al servidor se guardan, sin borrado, como respaldo de los recorridos.
- Desde `@central/core` solo se usa `import type`. La app no importa código de core en tiempo de ejecución.
- Todos los textos visibles en español. Las formas de pago se muestran con las mismas etiquetas que la consola: `cash` Efectivo, `transfer` Transferencia, `debit` Débito, `qr` QR, `company` Cuenta empresa, `art` ART.
- La URL del servidor sale de `EXPO_PUBLIC_SERVER_URL` si está definida. Si no, de `http://<host de Expo>:3000`, donde el host se toma de `Constants.expoConfig.hostUri`.
- Comandos: `corepack pnpm`; tests del paquete con `corepack pnpm --filter @central/driver test`.

## Review Focus

1. **Sin red al tocar Aceptar o Rechazar.** La respuesta no se pierde en silencio. El botón muestra "Sin conexión, reintentá" y la oferta sigue en pantalla. Al reconectar, el servidor reenvía la oferta vigente. Lo prueba Task 5: `send()` devuelve `false` con el socket cerrado.
2. **App cerrada o reiniciada en medio de un viaje.** Al volver, el viaje reaparece con su dirección y su punto. El token persiste y `GET /driver/me` restaura el viaje. Lo prueban Task 1 (endpoint) y Task 5 (acción `me` del reducer).
3. **Sesión revocada o abierta en otro teléfono.**
   - El cierre `4401` vuelve al login y borra el token.
   - El cierre `4000 replaced` muestra "Tu sesión se abrió en otro teléfono" y deja de reconectar.

   Lo prueba Task 5.
4. **La cuenta regresiva llega a 0.** Nunca muestra números negativos. A 0 los botones se deshabilitan y se lee "Oferta vencida" hasta que llegue `offer_closed`. Lo prueba Task 7 con `secondsLeft`.
5. **Doble toque en Aceptar o en un paso del viaje.** Se envía una sola vez: el botón queda deshabilitado hasta que llegue la respuesta del servidor. Lo prueban Task 7 y Task 8, con la marca `pending` en el estado.

---

### Task 1: Servidor — `GET /driver/me`

**Files:**
- Create: `apps/server/src/routes/driver.ts`, registrado en `apps/server/src/app.ts` junto a los otros módulos de rutas.
- Modify: `packages/core/src/protocol.ts`, para agregar el tipo `Trip`.
- Test: `apps/server/src/routes/driver.test.ts`, siguiendo el patrón de `auth.test.ts` con la base de test.

**Interfaces:**
- Consumes: `requireAuth('driver')` (de `auth.ts`), `tripOf(sql, driverId)` (de `repos/orders.ts`), `activeSanctions(sql, now)` y `app.fleet.label(driverId)`.
- Produces: `GET /driver/me` → `200 { label: string; trip: Trip | null; sanctionedUntil: string | null }`, con:
  ```ts
  export interface Trip { orderId: string; status: OrderStatus; address: string; pickup: LatLon; observation: string | null; payment: Payment; scheduledAt: string | null }
  ```

- [ ] **Step 1: Write the failing tests** (`driver.test.ts`):
  - `'sin viaje ni sanción devuelve trip null y sanctionedUntil null'`: login de chofer y luego `GET /driver/me` con `Bearer`. Espera `200` con `{ trip: null, sanctionedUntil: null }` y que `label` sea un string no vacío.
  - `'con un pedido en en_route devuelve el viaje'`: insertar un pedido asignado a ese chofer con `status 'en_route'`. Espera que `trip` sea `{ orderId, status: 'en_route', address, pickup, observation, payment, scheduledAt: null }`.
  - `'con sanción vigente devuelve su fin en ISO'`.
  - `'un token de operador recibe 403 y sin token 401'`.
- [ ] **Step 2: Run** `corepack pnpm --filter @central/server test -- driver`. Expected: FAIL (404).
- [ ] **Step 3: Implement.**
  - `label` sale de `app.fleet.label`. Si el chofer no está en la flota, se arma `"<auto> · <nombre>"` desde la DB, con la misma consulta que `hub.accept`.
  - `sanctionedUntil` es el `until` más lejano entre las sanciones vigentes del chofer, o `null`.
- [ ] **Step 4: Run** los tests del servidor y `corepack pnpm -r typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): GET /driver/me para que la app recupere viaje y sanción`.

### Task 2: Servidor — guardar todos los recorridos

Pedido del usuario: "necesitamos que se guarden todos los recorridos que se realizan a modo de respaldo por si en algún momento se necesitan".

**Files:**
- Create: `apps/server/src/migrations/003_fixes.sql`:
  ```sql
  create table fixes (
    id bigserial primary key, driver_id text not null, vehicle_id text not null,
    at timestamptz not null, lat double precision not null, lon double precision not null
  );
  create index fixes_driver_at on fixes(driver_id, at);
  ```
- Create: `apps/server/src/repos/fixes.ts` y su test.
- Modify:
  - `apps/server/src/hub.ts`: en `handleDriver`, cada `fix` válido se inserta.
  - `apps/server/src/routes/orders.ts`: ruta del recorrido de un viaje.
  - `apps/server/src/routes/admin.ts`: ruta de recorridos por chofer y rango.
- Test: `apps/server/src/routes/tracks.test.ts` (o agregado a los tests existentes de `orders` y `admin`) y `apps/server/src/hub.test.ts`.

**Interfaces:**
- Consumes: la sesión del chofer en `hub.accept`, que ya tiene `auth.vehicleId`, y `orderEvents()` de `repos/orders.ts`.
- Produces:
  - `insertFix(sql, f: { driverId: string; vehicleId: string; at: Date; lat: number; lon: number }): Promise<void>`.
  - `fixesBetween(sql, driverId: string, from: Date, to: Date): Promise<{ at: string; lat: number; lon: number }[]>`, ordenado por `at` ascendente.
  - `GET /orders/:id/track` (operador) → `{ driverId: string | null; points: { at, lat, lon }[] }`:
    - Son los fixes del chofer del pedido entre el evento `accept` y el evento `finish` o `cancel` (o ahora, si el viaje sigue en curso).
    - Si el pedido nunca tuvo chofer: `{ driverId: null, points: [] }`.
    - Si el pedido no existe: `404`.
  - `GET /admin/tracks?driverId=&from=&to=` (admin) → `{ points: [...] }`:
    - `from` y `to` en ISO, y el rango no puede pasar de 24 h. Si pasa: `400 { error: 'range_too_long' }`.
    - Fechas inválidas: `400 { error: 'invalid_range' }`.

- [ ] **Step 1: Write the failing tests:**
  - `hub.test.ts`: un chofer conectado envía dos `fix` y quedan dos filas en `fixes`, con su `driver_id`, su `vehicle_id` y `lat`/`lon` exactos.
  - `hub.test.ts`: un `fix` fuera de rango (`lat: 200`) no se guarda.
  - `hub.test.ts`: si `insertFix` falla (simularlo cerrando o rompiendo la consulta), el fix igual actualiza la flota y el error se loguea; no corta el socket.
  - `/orders/:id/track`: con fixes antes, durante y después del viaje, devuelve solo los del viaje, en orden.
  - `/orders/:id/track`: un pedido sin chofer devuelve `points: []` y un id inexistente devuelve `404`.
  - `/admin/tracks`: un rango de 25 h da `400 range_too_long`; un token de operador recibe `403`.
- [ ] **Step 2: Run** `corepack pnpm --filter @central/server test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - El insert va después de actualizar la flota, dentro de la misma cadena por chofer. Un error se captura y se loguea (`app.log.error`), nunca se propaga.
  - No hay borrado ni retención: se guarda todo. Volumen estimado: 25 móviles, 1 fix cada 10 s y 12 h por noche dan unas 108.000 filas por noche, del orden de 10 MB.
  - El `at` del fix es la hora del servidor al recibirlo (`now()`).
- [ ] **Step 4: Run** los tests del servidor, del simulador (que también envía fixes) y `corepack pnpm -r typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): guardar todos los recorridos de los choferes`.

### Task 3: Paquete `apps/driver` (Expo) que arma su bundle

**Files:**
- Create: `apps/driver/` con `create-expo-app` (plantilla en blanco con TypeScript).
  - Renombrar el paquete a `@central/driver`.
  - Agregar `"@central/core": "workspace:*"` (solo tipos).
  - Scripts: `start` (`expo start`), `test` (`vitest run`) y `typecheck` (`tsc --noEmit`).
- Create: `apps/driver/vitest.config.ts`, con `environment: 'node'` e `include: ['src/**/*.test.ts']`.
- Create: `apps/driver/src/serverUrl.ts` y `src/serverUrl.test.ts`.
- Modify: `apps/driver/App.tsx`. Pantalla mínima "Central — Chofer" que muestra la URL del servidor que va a usar.

**Interfaces:**
- Produces: `serverUrl(hostUri: string | undefined, override: string | undefined): string` y `wsUrl(base: string, token: string): string`.

- [ ] **Step 1: Write the failing tests** (`serverUrl.test.ts`):
  ```ts
  expect(serverUrl('192.168.1.5:8081', undefined)).toBe('http://192.168.1.5:3000');
  expect(serverUrl('192.168.1.5:8081', 'https://x.example/api/')).toBe('https://x.example/api');
  expect(serverUrl(undefined, undefined)).toBe('http://localhost:3000');
  expect(wsUrl('http://h:3000', 'a b')).toBe('ws://h:3000/ws?token=a%20b');
  expect(wsUrl('https://h', 't')).toBe('wss://h/ws?token=t');
  ```
- [ ] **Step 2: Run** `corepack pnpm --filter @central/driver test`. Expected: FAIL.
- [ ] **Step 3: Implement** `serverUrl.ts`. Si el bundler de Metro no resuelve módulos por los symlinks de pnpm:
  - poner `node-linker=hoisted` en el `.npmrc` raíz;
  - reinstalar;
  - volver a correr los tests de todo el workspace.

  Anotar la decisión en el reporte.
- [ ] **Step 4: Run.**
  - Tests y `typecheck` del paquete: PASS.
  - `corepack pnpm --filter @central/driver exec expo export --platform ios --output-dir /tmp/driver-export`: termina sin errores, lo que prueba que Metro arma el bundle.
  - `corepack pnpm -r --workspace-concurrency=1 test`: sigue en verde.
- [ ] **Step 5: Commit** `feat(driver): paquete Expo de la app de choferes`.

### Task 4: Login con elección de auto y sesión persistente

**Files:**
- Create: `apps/driver/src/api.ts`, `src/api.test.ts`, `src/session.ts` y `src/screens/Login.tsx`.
- Modify: `App.tsx`. Sin sesión muestra `Login`; con sesión, por ahora, un texto "Sesión iniciada" y el botón "Cerrar sesión".

**Interfaces:**
- Produces:
  - `type LoginResult = { ok: true; token: string; vehicleId: string } | { ok: false; chooseVehicle: { id: string; label: string }[] } | { ok: false; error: string }`.
  - `login(base: string, username: string, password: string, vehicleId?: string, f = fetch): Promise<LoginResult>`.
  - `errorText(code: string): string`.
  - `api<T>(base: string, token: string, method: string, path: string, body?: unknown, f = fetch): Promise<T>`, que lanza `ApiError { status, code }`.
  - `session.ts`:
    - `loadSession(): Promise<Session | null>`;
    - `saveSession(s: Session): Promise<void>`;
    - `clearSession(): Promise<void>`;
    - con `Session = { token: string; vehicleId: string }`, guardada en `expo-secure-store` bajo la clave `central.session`.

- [ ] **Step 1: Write the failing tests** (`api.test.ts`, con fetch simulado):
  - `200 { token, vehicleId }` → `{ ok: true, token, vehicleId }`.
  - `409 { error: 'choose_vehicle', vehicles: [{ id: 'v1', label: 'Auto 1', plate: 'X' }] }` → `{ ok: false, chooseVehicle: [{ id: 'v1', label: 'Auto 1' }] }`.
  - Los errores se mapean con `errorText`:
    - `401 invalid_credentials` → `'Usuario o contraseña incorrectos'`;
    - `409 vehicle_in_use` → `'Ese auto ya está en uso'`;
    - `409 no_vehicle` → `'No tenés autos habilitados, hablá con la central'`;
    - `409 vehicle_not_allowed` → `'No estás habilitado para ese auto'`.
  - Si fetch lanza, el resultado es `{ ok: false, error: 'Sin conexión con la central' }`.
  - Con `vehicleId`, el body enviado incluye `vehicleId`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Comportamiento de la pantalla de login:
  - `Login` guarda la contraseña solo en memoria mientras el chofer elige auto. Al elegir, repite el login con `vehicleId`.
  - Con `ok: true`, guarda la sesión y llama a `onLoggedIn(session)`.
  - El botón queda deshabilitado mientras espera, para evitar doble envío.
- [ ] **Step 4: Run** los tests y `typecheck` del paquete. Expected: PASS.
- [ ] **Step 5: Commit** `feat(driver): login con elección de auto y sesión guardada`.

### Task 5: Estado y conexión en vivo

**Files:**
- Create: `apps/driver/src/state.ts`, `src/state.test.ts`, `src/conn.ts` y `src/conn.test.ts`.

**Interfaces:**
- Consumes: tipos `ToDriver`, `DriverMsg`, `MessageView` y `Trip` de `@central/core`; `api()` de Task 4.
- Produces:
  ```ts
  type Offer = Extract<ToDriver, { t: 'offer' }>;
  interface DriverState {
    conn: 'connecting' | 'online' | 'offline' | 'replaced';
    free: boolean;                       // intención del chofer: LIBRE/OCUPADO
    offer: Offer | null; lastOffer: Offer | null; note: string | null; // note: aviso breve ("La oferta venció", etc.)
    trip: Trip | null; pending: boolean; // pending: esperando respuesta a un envío
    messages: MessageView[]; sanctionedUntil: string | null; label: string;
  }
  type Action =
    | { t: 'server'; msg: ToDriver }
    | { t: 'me'; label: string; trip: Trip | null; sanctionedUntil: string | null }
    | { t: 'conn'; conn: DriverState['conn'] }
    | { t: 'free'; free: boolean } | { t: 'sent' } | { t: 'history'; messages: MessageView[] } | { t: 'clearNote' };
  export const INITIAL: DriverState;
  export function reduce(s: DriverState, a: Action): DriverState;
  ```
  `conn.ts`:
  ```ts
  class Conn {
    constructor(o: { base: string; token: string; ws?: (url: string) => WsLike; dispatch: (a: Action) => void;
                     onLogout: () => void; getFree: () => boolean; getFix: () => { lat: number; lon: number } | null;
                     getLastMessageAt: () => string | null; fetchImpl?: typeof fetch });
    start(): void; stop(): void;
    send(m: DriverMsg): boolean;   // false si el socket no está abierto
  }
  ```

- [ ] **Step 1: Write the failing tests.**

  `state.test.ts`:
  - `offer` guarda la oferta en `offer` y en `lastOffer`, limpia `note` y pone `pending: false`.
  - `offer_closed` con `accepted` limpia `offer`. El viaje llega por el `trip_state` siguiente.
  - `offer_closed` con `rejected`, `timeout` o `cancelled` limpia `offer`, pone `pending: false` y pone `note`:
    - `'Rechazaste la oferta'`;
    - `'La oferta venció'`;
    - `'La central canceló el pedido'`.
  - `offer_closed` de otro `orderId` no toca la oferta vigente.
  - `trip_state` `assigned` con `lastOffer.orderId` igual arma `trip` desde `lastOffer`, con el `status` recibido.
  - `trip_state` `en_route` con el mismo `orderId` actualiza `status` y pone `pending: false`.
  - `trip_state` `finished` deja `trip: null`, `free: true` y `pending: false`.
  - `trip_state` `cancelled` deja `trip: null`, `free: true` y `note: 'La central canceló el viaje'`.
  - `trip_state` de un pedido desconocido deja `trip` como está. Para ese caso `Conn` vuelve a pedir `/driver/me`.
  - `me` reemplaza `label`, `trip` y `sanctionedUntil`; si trae viaje, pone `free: false`.
  - `sanctioned` con `until: null` limpia la sanción.
  - `message` agrega el mensaje sin duplicar por `id`.
  - `history` agrega los mensajes nuevos y deja la lista ordenada por `at`.
  - `sent` pone `pending: true`; `clearNote` pone `note: null`.

  `conn.test.ts`, con un WebSocket falso como el de `apps/simulator/src/driver.test.ts`:
  - Al abrir:
    - despacha `conn online`;
    - envía `{ t: 'state', state: getFree() ? 'free' : 'busy' }` y el fix si existe;
    - pide `GET /driver/me` y `GET /messages?since=<getLastMessageAt() ?? 1970-01-01T00:00:00.000Z>`, y despacha `me` y `history`.
  - Un `trip_state` de un pedido que el estado no conoce dispara otro `GET /driver/me`. `Conn` lo decide comparando con el último `me` o `trip` despachado, sin leer el estado de React.
  - Si se cierra con código `1006`, despacha `offline` y reintenta en 1 s, 2 s y 4 s, con tope de 10 s. Se prueba con timers falsos de Vitest. El backoff vuelve a 1 s después de una conexión exitosa.
  - Si se cierra con `4401`, llama a `onLogout` y no reintenta.
  - Si se cierra con `4000`, despacha `replaced` y no reintenta.
  - `send()` con el socket cerrado devuelve `false` y no lanza.
  - `stop()` cancela el reintento pendiente.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** El reducer es puro. `Conn` no importa nada de React Native y usa `globalThis.WebSocket` por defecto.
- [ ] **Step 4: Run** los tests y `typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(driver): estado del chofer y conexión con reconexión`.

### Task 6: Pantalla principal — conexión, LIBRE/OCUPADO, GPS y mapa

**Files:**
- Create:
  - `apps/driver/src/rules.ts` y `src/rules.test.ts`;
  - `src/useDriver.ts`, el hook que une `reduce`, `Conn`, GPS y sesión;
  - `src/screens/Home.tsx`;
  - `src/MapWeb.tsx`, un WebView con Leaflet.
- Modify: `App.tsx`, para que con sesión muestre `Home`.

**Interfaces:**
- Consumes: `Conn`, `reduce`, `INITIAL` (Task 5); `loadSession` y `clearSession` (Task 4).
- Produces:
  - `shouldSendFix(last: { lat: number; lon: number; at: number } | null, next: { lat: number; lon: number }, now: number): boolean`. Devuelve `true` si no hay anterior, si pasaron 10 s o más, o si se movió 30 m o más (haversine).
  - `useDriver(session: Session, onLogout: () => void): { s: DriverState; send(m: DriverMsg): boolean; setFree(free: boolean): void; logout(): Promise<void>; fix: { lat: number; lon: number } | null; gpsError: string | null; base: string; token: string }`. `send` despacha `sent` cuando devuelve `true`.

- [ ] **Step 1: Write the failing tests** (`rules.test.ts`), para `shouldSendFix`:
  - sin anterior → `true`;
  - 5 s y 10 m → `false`;
  - 5 s y 40 m → `true`;
  - 11 s y 0 m → `true`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
  - **GPS:** `expo-location`, con permiso en primer plano y `watchPositionAsync` (precisión `High`, `distanceInterval: 10`). Cada lectura pasa por `shouldSendFix` antes de enviar `{ t: 'fix', lat, lon }`. Si el permiso se niega, `gpsError` es `'Activá la ubicación para recibir viajes'` y se muestra en rojo.
  - **Teléfono despierto:** `useKeepAwake()` en el componente raíz mientras haya sesión, en todas las pantallas (Home, Oferta, Mensajes). Sin sesión, en el login, el teléfono puede apagar la pantalla normalmente.
  - **Barra de conexión** arriba, siempre visible:
    - verde "Conectado";
    - gris "Conectando…";
    - rojo "Sin conexión — reconectando…";
    - "Tu sesión se abrió en otro teléfono" con un botón "Volver a ingresar", que borra la sesión.
  - **Botón grande LIBRE/OCUPADO:** amarillo `#facc15` si está libre y azul `#2563eb` si está ocupado (los colores del mapa de la consola). Envía `{ t: 'state' }` y queda deshabilitado mientras hay viaje.
  - **Sanción:** si `sanctionedUntil` es futuro, se muestra "Sancionado hasta HH:MM".
  - **`MapWeb`:**
    - Leaflet desde unpkg (`leaflet@1.9.4`) y tiles `https://tile.openstreetmap.org/{z}/{x}/{y}.png`.
    - Recibe `me` y `pickup` con `injectJavaScript`.
    - Dibuja un punto propio azul y el pedido como un punto verde. Centra en el chofer, o en ambos si hay viaje.
  - **Cerrar sesión:** está en Home. Llama a `POST /auth/logout` (ignorando errores) y luego a `clearSession`.
- [ ] **Step 4: Run** los tests y `typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(driver): pantalla principal con conexión, LIBRE/OCUPADO, GPS y mapa`.

### Task 7: Oferta con cuenta regresiva y alerta

**Files:**
- Modify: `apps/driver/src/rules.ts` y `src/rules.test.ts`.
- Create: `src/screens/Offer.tsx` y `assets/oferta.wav`, un tono corto. Se genera con un script Node de un solo uso, por ejemplo una onda de 880 Hz durante 0,4 s; el script no se commitea.
- Modify: `Home.tsx`, que muestra `Offer` encima de todo cuando `s.offer` existe y `s.note` como aviso que se borra a los 5 s (`clearNote`).

**Interfaces:**
- Produces:
  - `secondsLeft(deadline: string, now: number): number`. Calcula `Math.max(0, Math.ceil((Date.parse(deadline) - now) / 1000))`.
  - `paymentLabel(p: Payment): string`, con las etiquetas de Global Constraints.

- [ ] **Step 1: Write the failing tests:**
  - `secondsLeft` con un deadline a 59,2 s da `60`;
  - con un deadline ya pasado da `0`, nunca negativo;
  - `paymentLabel('cash')` → `'Efectivo'` y `paymentLabel('company')` → `'Cuenta empresa'`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** `Offer`:
  - dirección en grande;
  - observación;
  - "Programado HH:MM" si hay `scheduledAt`;
  - forma de pago;
  - cuenta regresiva en segundos.

  Botones **Aceptar** (verde) y **Rechazar** (rojo):
  - cada uno envía `{ t: 'offer_reply', orderId, accept }`;
  - si `send` devuelve `false`, muestra "Sin conexión, reintentá";
  - quedan deshabilitados con `pending` o cuando quedan 0 s, y en ese caso se lee "Oferta vencida".

  Al llegar una oferta, la app vibra (`Vibration.vibrate([0, 500, 300, 500])`) y suena `oferta.wav` con `expo-audio`. Se repite cada 5 s hasta que el chofer responda (`pending`) o la oferta se cierre.
- [ ] **Step 4: Run** los tests y `typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(driver): pantalla de oferta con cuenta regresiva y alerta`.

### Task 8: Flujo del viaje

**Files:**
- Modify: `apps/driver/src/rules.ts` y `src/rules.test.ts`; `src/screens/Home.tsx`.

**Interfaces:**
- Produces: `nextStep(status: OrderStatus): { step: 'start_route' | 'pickup' | 'finish'; label: string } | null`.

- [ ] **Step 1: Write the failing tests:**
  - `assigned` → `{ step: 'start_route', label: 'Voy en camino' }`;
  - `en_route` → `{ step: 'pickup', label: 'Pasajero a bordo' }`;
  - `on_board` → `{ step: 'finish', label: 'Finalizar viaje' }`;
  - `finished` → `null`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** el panel del viaje en `Home`, sobre el mapa:
  - estado ("Asignado", "En camino" o "Con pasajero");
  - dirección, observación y forma de pago;
  - un botón con `nextStep(...).label`, que envía `{ t: 'trip', orderId, step }`. Está deshabilitado con `pending`, y si `send` es `false` muestra "Sin conexión, reintentá".
- [ ] **Step 4: Run** los tests y `typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(driver): flujo del viaje`.

### Task 9: Mensajes y audios

**Files:**
- Create: `apps/driver/src/screens/Messages.tsx`.
- Modify: `rules.ts` y su test; `Home.tsx`, que suma un botón "Mensajes" con contador de no leídos.

**Interfaces:**
- Consumes: `s.messages` (Task 5) y los endpoints existentes `GET /audio/:id` (con `Bearer`; el `audioUrl` del mensaje ya trae la ruta) y `POST /messages/audio?to=operators` (body binario con `content-type audio/*`).
- Produces: `unread(messages: MessageView[], lastSeenAt: string | null): number`, que cuenta los mensajes con `at > lastSeenAt` y `to !== 'operators'`. Los propios van siempre a `operators`.

- [ ] **Step 1: Write the failing tests** para `unread`:
  - sin `lastSeenAt` cuenta todos los que no van a `operators`;
  - con `lastSeenAt` cuenta solo los posteriores;
  - los que van a `operators`, que son los propios, no cuentan.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** `Messages`:
  - Lista con hora, "Central" o "Vos" (si `to === 'operators'`) y el texto, o un botón ▶︎ si es audio.
  - **Reproducir:** `expo-audio` con `{ uri: base + audioUrl, headers: { Authorization: 'Bearer ' + token } }`. Si falla, muestra "No se pudo reproducir" con un botón para reintentar.
  - **Grabar:** botón "Mantener para hablar", con `useAudioRecorder(RecordingPresets.HIGH_QUALITY)`. Al soltar sube el archivo con `uploadAsync` de `expo-file-system/legacy` (`httpMethod 'POST'`, `uploadType BINARY_CONTENT`, header `content-type: audio/mp4`). Si falla, muestra "No se envió" con un botón para reintentar.
  - Abrir la pantalla actualiza `lastSeenAt`, que se guarda en memoria.
- [ ] **Step 4: Run** los tests y `typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(driver): mensajes y audios`.

### Task 10: README y prueba en el iPhone

**Files:**
- Modify: `README.md`. Agregar una sección "App de choferes" con:
  - el comando `corepack pnpm --filter @central/driver start`;
  - instalar Expo Go desde el App Store y escanear el QR con la cámara;
  - que el iPhone y la Mac estén en la misma WiFi;
  - si el teléfono no conecta, revisar que el firewall de macOS permita conexiones entrantes a Node en el puerto 3000;
  - cómo crear un chofer de prueba desde la consola (Administración → Choferes);
  - la limitación conocida: los audios grabados en la consola (webm/opus) pueden no reproducirse en iPhone; en Android sí.

- [ ] **Step 1: Escribir la sección del README.**
- [ ] **Step 2: Recorrido manual, que hace el usuario con el controlador**, con servidor, consola y simulador corriendo:
  1. Login con un chofer creado en la consola. Si tiene dos autos, se le pide elegir.
  2. Cerrar Expo Go y volver a abrir: sigue logueado.
  3. LIBRE → el punto del iPhone aparece amarillo en la consola.
  4. Cargar en la consola un pedido cerca del iPhone → llega la oferta con sonido y cuenta regresiva → Aceptar.
  5. "Voy en camino" → "Pasajero a bordo" → "Finalizar viaje". La consola refleja cada paso.
  6. Dejar vencer una oferta: aparece "La oferta venció" y el pedido pasa a despacho manual en la consola.
  7. Activar el modo avión 20 s durante un viaje: aparece "Sin conexión — reconectando…" y al volver el viaje sigue en pantalla.
  8. Mandar un audio desde el iPhone; se escucha en la consola.
- [ ] **Step 3: Commit** `docs: cómo probar la app de choferes en el iPhone`.
