# Grupo 3 — Panel de radio: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Panel "Radio" siempre visible en la consola: últimas llamadas de los móviles (audios a la central), la última en grande, reproducción automática en cola y botón "Hablar" de mantener apretado.

**Architecture:** Sólo consola. Una "llamada" es un `MessageView` con `to === 'operators'` y `audioUrl`, tomado del historial (`GET /messages?since=`) y de `live.messages`. Se extraen dos helpers de `Messages.tsx` para no duplicar: la descarga autenticada del audio (va a `api.ts`, único acceso al backend) y la grabación (`record.ts`).

**Tech Stack:** React 18, Vitest 2, Testing Library, user-event.

**Spec:** `docs/superpowers/specs/2026-12-22-paridad-grupo3-radio-design.md`

## Global Constraints
- Sin cambios en servidor, base de datos ni app de choferes.
- Llamada = `m.to === 'operators' && m.audioUrl !== null`. Historial: 12 h (`Date.now() - 12 * 3600_000`), igual que `Messages`.
- Lista: máximo 10 llamadas, la más nueva primero, hora con `hhmm()` de `./time`.
- Nombre del móvil: `live.moviles[m.from]?.label ?? 'Móvil'`, mostrado como `Móvil <label>` (si no hay label, `Móvil`).
- Envío: `api('POST', `/messages/audio?to=${encodeURIComponent(driverId)}`, undefined, { rawBody: blob, contentType: type })`. Error: texto exacto "No se pudo enviar el audio".
- Copys exactos: título `Radio`; botón `Mantener para hablar` / mientras graba `Soltá para enviar`; aviso `Activar sonido`; "hace N s" para < 60 s y "hace N min" para ≥ 60 s.
- Sólo suenan solos los audios llegados por `live.messages` **después** de montar el panel; el historial y lo que ya estaba en `live.messages` al montar nunca suenan solos. Un audio no suena solo dos veces.
- `import type` desde `@central/core`; clases en `styles.css`, sin `style=""`.
- Comandos: `corepack pnpm --filter @central/console test`, `corepack pnpm -r typecheck`.

## Review Focus
1. Reconexión: al volver `online` se recarga el historial; esos audios no deben sonar → test en Task 2 (rerender con `online` false→true y un audio nuevo en el GET: `play` no se llama).
2. Dos audios llegan juntos: el segundo espera a `ended` del primero → test en Task 2.
3. Autoplay bloqueado (`play()` rechaza): aparece "Activar sonido", al tocarlo se reintenta el mismo audio y el aviso se va → test en Task 2.
4. Soltar "Hablar" antes de que `getUserMedia` resuelva: no se envía nada y el micrófono se libera → test en Task 3.
5. Móvil elegido se desconecta: "Hablar" queda deshabilitado → test en Task 3.

---

### Task 1: Extraer helpers de audio y grabación

**Files:**
- Modify: `apps/console/src/api.ts`, `apps/console/src/Messages.tsx`
- Create: `apps/console/src/record.ts`
- Test: `apps/console/src/Messages.test.tsx` (los existentes deben seguir pasando sin cambios)

**Interfaces:**
- Produces: `export async function audioBlobUrl(url: string): Promise<string>` en `api.ts` — hace `fetch('/api' + url, { headers: { Authorization: 'Bearer <token>' } })`, en 401 llama `logout()`, si `!res.ok` lanza `ApiError(res.status, 'audio')`, devuelve `URL.createObjectURL(blob)`.
- Produces: `export async function startRecording(): Promise<{ stop(): Promise<{ blob: Blob; type: string }>; cancel(): void }>` en `record.ts` — pide micrófono, elige `['audio/mp4;codecs=mp4a.40.2', 'audio/mp4']` si `MediaRecorder.isTypeSupported`, si no `'audio/webm'`; `stop()` detiene, libera las pistas y resuelve con el blob; `cancel()` detiene y libera sin resolver nada útil. Si `getUserMedia` falla, libera y relanza.
- Produces: `export const canRecord = () => typeof MediaRecorder !== 'undefined'` en `record.ts`.

- [ ] **Step 1:** Mover la lógica de `Audio.load()` y `toggleRec()` de `Messages.tsx` a esos helpers; `Messages` los usa sin cambiar textos ni comportamiento.
- [ ] **Step 2:** `corepack pnpm --filter @central/console test` → todos pasan (105). `corepack pnpm -r typecheck` → OK.
- [ ] **Step 3:** Commit `refactor(console): helpers de audio y grabación`.

### Task 2: Panel Radio (lista, última llamada, reproducción en cola)

**Files:**
- Create: `apps/console/src/Radio.tsx`, `apps/console/src/Radio.test.tsx`
- Modify: `apps/console/src/App.tsx` (montar `<Radio live={live} now={now} online={status === 'online'} />` como primer hijo del `<div hidden={tab !== 'ops'}>`), `apps/console/src/styles.css` (`.radio`, `.radio-last`, `.radio-list`, `.radio-talk`)

**Interfaces:**
- Consumes: `audioBlobUrl` (Task 1).
- Produces: `export function Radio({ live, now, online = true }: { live: Live; now: Date; online?: boolean })`. Estado interno `selected: string | null` (driverId); al llegar una llamada nueva, `selected` pasa a su `from`. Task 3 agrega el botón dentro de este componente.

Reproducción: un único `HTMLAudioElement` (`new Audio()`) y una cola de ids; al terminar (`ended`) o fallar la descarga, sigue el siguiente. Las ids presentes en `live.messages` al montar se marcan como vistas.

- [ ] **Step 1: Tests (fallan)** en `Radio.test.tsx`, con `api` mockeado como en `Messages.test.tsx`, `audioBlobUrl` mockeado (`vi.mock('./api', …)` devolviendo `'blob:<id>'`) y `window.Audio` stubeado con un fake que registra `src`, expone `play: vi.fn()` (resuelve o rechaza según el test) y permite disparar `ended`:
  - `muestra en grande el último móvil que llamó y la lista, más nueva primero` — historial con llamadas de d1 (12:01) y d2 (12:03) → `.radio-last` contiene `Móvil 7` (label de d2) y `hace 30 s` con `now` = 12:03:30; la lista tiene 2 filas, la primera con `Móvil 7`.
  - `ignora textos y audios enviados por la central` — mensajes `to: 'd1'` con audio y `to: 'operators'` sin audio no aparecen.
  - `muestra como máximo 10 llamadas`.
  - `una llamada nueva en vivo suena sola y elige ese móvil` — rerender agregando a `live.messages` una llamada de d2 → `play` llamado con `src` `blob:<id>`.
  - `el historial y lo que ya estaba en vivo al montar no suenan` (Review Focus 1: incluye rerender con `online` false→true y una llamada nueva sólo en el GET).
  - `dos llamadas seguidas suenan en orden` (Review Focus 2): tras la segunda, `play` llamado una vez; al disparar `ended`, la segunda vez con el segundo `src`.
  - `si el navegador bloquea el sonido aparece Activar sonido` (Review Focus 3): `play` rechaza → botón `Activar sonido`; al tocarlo `play` se reintenta y el botón desaparece.
  - `tocar una llamada de la lista la reproduce`.
  - `móvil fuera de la flota se muestra como Móvil`.
- [ ] **Step 2:** `corepack pnpm --filter @central/console test Radio` → FAIL (no existe `Radio`).
- [ ] **Step 3:** Implementar `Radio`, montarlo en `App.tsx`, estilos (panel compacto; `.radio-last` con número grande en `--asfalto` y borde `--ambar`).
- [ ] **Step 4:** Tests de consola completos pasan; typecheck OK.
- [ ] **Step 5:** Commit `feat(console): panel de radio con últimas llamadas`.

### Task 3: Botón "Hablar" (mantener apretado)

**Files:**
- Modify: `apps/console/src/Radio.tsx`, `apps/console/src/Radio.test.tsx`

**Interfaces:**
- Consumes: `startRecording`, `canRecord` (Task 1); `selected` (Task 2).

Botón `.radio-talk`: `onPointerDown` → `startRecording()`; `onPointerUp` / `onPointerLeave` → si ya grabando, `stop()` y enviar a `selected`; si `startRecording` todavía no resolvió, marcar soltado y al resolver llamar `cancel()` sin enviar. Deshabilitado si `!canRecord()`, `!selected`, `!live.moviles[selected]?.connected` o envío en curso. Con el botón deshabilitado por micrófono, `title="Micrófono no disponible"`.

- [ ] **Step 1: Tests (fallan)**, con `./record` mockeado (`startRecording` → `{ stop: async () => ({ blob, type: 'audio/webm' }), cancel: vi.fn() }`, `canRecord` → true):
  - `mantener y soltar manda el audio al último que llamó` → `api` llamado con `('POST', '/messages/audio?to=d2', undefined, { rawBody: blob, contentType: 'audio/webm' })`.
  - `mientras graba dice Soltá para enviar`.
  - `soltar antes de que arranque el micrófono no envía` (Review Focus 4): `startRecording` resuelve después del `pointerup` → `cancel` llamado, `api` no llamado con `/messages/audio`.
  - `con el móvil desconectado Hablar queda deshabilitado` (Review Focus 5).
  - `sin llamadas Hablar queda deshabilitado`.
  - `si falla el envío muestra No se pudo enviar el audio`.
- [ ] **Step 2:** Correrlos → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Tests de consola completos y typecheck pasan.
- [ ] **Step 5:** Commit `feat(console): botón Hablar en el panel de radio`.
