# AGENTS.md — Central (despacho de remisería)

Lineamientos de trabajo para este repo, adaptados de los del Estudio Rocha & Asociados. Si tenés una duda, seguí lo que ya hace el proyecto y documentá la excepción.

## Base del proyecto

- **Monorepo pnpm.** Corré siempre `corepack pnpm …` y versioná `pnpm-lock.yaml`. Usá Node 24 (`engines` pide >=22). Todo es TypeScript strict y ESM, y los tests usan Vitest 2.
- **Paquetes:**
  - `packages/core`: dominio puro, sin E/S (tipos, `applyEvent`, despacho, elegibilidad).
  - `apps/server`: Fastify 5 con `postgres` y SQL plano.
  - `apps/console`: Vite 5, React 18 y react-leaflet 4.
  - `apps/driver`: Expo SDK 58 y React 19.
  - `apps/simulator`: el simulador.
- **Antes de implementar,** revisá el diseño y el plan vigentes en `docs/superpowers/` y las convenciones del módulo. Priorizá las dependencias instaladas.
- **Limitá los cambios al alcance pedido.** No reformatees archivos completos, no toques módulos ajenos al pedido y no agregues abstracciones para "más adelante".
- **Por ahora todo es simulación.** No conectar choferes ni la central reales sin que el usuario lo decida.

## Flujo de trabajo

- Cada funcionalidad nueva sigue estos pasos:
  1. Diseño en `docs/superpowers/specs/AAAA-MM-DD-<tema>-design.md`, aprobado por el usuario.
  2. Plan en `docs/superpowers/plans/`.
  3. Ejecución por tareas con TDD y revisión.
  4. PR a `main`.
- Trabajá en una rama, nunca directo en `main`. Antes de hacer push o merge, confirmá con el usuario, salvo que lo haya autorizado para ese trabajo.
- Respondé y escribí los textos visibles en español.

## Seguimiento con STATUS.md

- Mantené `STATUS.md` versionado en la raíz. Al retomar, leé `AGENTS.md` y `STATUS.md`, y verificá el código y `git log`: el resumen puede estar desactualizado.
- Registrá con fecha:
  - objetivo y alcance;
  - avances y trabajo en curso;
  - pendientes y bloqueos;
  - decisiones vigentes;
  - verificaciones y próximo paso.
- Distinguí entre cambio local, PR, merge y prueba en dispositivo real. Indicá qué pruebas pasaron, cuáles fallaron y cuáles no se ejecutaron.
- Reemplazá la información obsoleta. No copies conversaciones, código ni logs. No guardes secretos ni datos de pasajeros o choferes.
- Objetivo: hasta 100 líneas. Si se supera, condensá lo cerrado sin perder pendientes, bloqueos ni decisiones vigentes.

## Estructura existente

| Ruta | Responsabilidad |
|---|---|
| `packages/core/src/` | Tipos (`types.ts`), máquina de estados del pedido (`order.ts`), despacho y elegibilidad. Sin E/S. |
| `apps/server/src/routes/*.ts` | HTTP: valida entrada y permisos y llama a repos y al dispatcher. |
| `apps/server/src/repos/*.ts` | **Único lugar con SQL.** Mapea filas a tipos de core (`toOrder`, etc.). |
| `apps/server/src/migrations/NNN_*.sql` | Esquema. Se aplican al arrancar (`migrate.ts`). Numeración correlativa; nunca se edita una migración ya mergeada. |
| `apps/server/src/dispatcher.ts`, `hub.ts`, `eta.ts`, `geocode.ts` | Despacho, WebSocket, OSRM y Nominatim. Cada integración externa vive en su propio archivo. |
| `apps/console/src/api.ts` | **Único acceso al backend** desde la consola (`api()`, `login`, `session`). |
| `apps/console/src/useLive.ts`, `live.ts` | Estado en vivo por WebSocket. |
| `apps/console/src/styles.css` | Estilos de la consola. |
| `apps/driver/src/api.ts`, `useDriver.ts`, `state.ts` | Acceso al backend, conexión y estado de la app de choferes. |

- **Respetá los nombres vigentes.** Antes de crear una función o un componente, buscá uno equivalente. Reutilizalo o amplialo si conserva su responsabilidad, y revisá sus consumidores.
- **La consola importa de `@central/core` sólo con `import type`.**
- **Al modificar una pantalla,** conservá filtros, estados, permisos y el aspecto de la tabla o mapa existentes.

## Reglas obligatorias

- **Backend.** Validá `params`, `query` y `body` en la ruta y tomá sólo los campos permitidos. Las consultas van parametrizadas (tagged template de `postgres`); nunca armes SQL concatenando texto. En errores 5xx devolvé mensajes genéricos.
- **Permisos.** Validá rol y propiedad en el servidor: operador, admin y chofer (`req.auth`). Ocultar un botón en la consola no reemplaza esa validación.
- **Datos nuevos.** Las columnas nuevas son opcionales (`null`) o tienen valor por defecto, para no romper los pedidos existentes. Un dato que se "copia al crear" (por ejemplo, el operador del pedido) no se recalcula después.
- **Servicios externos** (OSRM, Nominatim):
  - siempre con timeout y con una degradación clara (ETA por línea recta, `degraded: true`);
  - Nominatim con User-Agent genérico (`remis-central/0.1`);
  - nunca mandes datos personales en headers ni en URLs.
- **Datos personales.** Teléfonos, direcciones, audios y recorridos de pasajeros y choferes no van a servicios externos (salvo la dirección a geocodificar) ni a los logs.
- **Estados en la interfaz.** En acciones remotas, mostrá carga, vacío y error, y deshabilitá el envío mientras esté en curso para evitar pedidos duplicados.
- **Estilos.** En código nuevo, usá clases en `styles.css` en vez de `style=""`. `style` se permite sólo para valores dinámicos (colores por estado, posiciones).

## Entornos

- Las variables se leen de `.env`, que está excluido de Git. Versioná `.env.example` y actualizalo cuando agregues una variable. No pongas credenciales en el código.
- Docker compose levanta:
  - `db` en 5432 (desarrollo);
  - `db_test` en 5433 (tests del servidor);
  - `osrm` en 5000 (`OSRM_PORT`; en macOS, donde AirPlay ocupa el 5000, usá 5001 vía `OSRM_PORT`).
- Arrancá con `docker compose start` y pará con `docker compose stop`; los datos se conservan.
- Las variables que llegan a la consola o a la app son públicas. Los secretos van en el servidor.
- El repo `SLorenzatti12/Central` es **público**: no commitees `.env`, credenciales ni datos reales.

## Antes de entregar

- **Siempre:** `corepack pnpm -r typecheck` y los tests de cada paquete tocado (`corepack pnpm --filter <pkg> test`). Los del servidor necesitan sólo `db_test` (el test contra OSRM real se saltea sin `OSRM_URL`); los del simulador también necesitan OSRM levantado.
- **Si tocaste la consola:** probala en el navegador, también con la ventana chica.
- **Si tocaste la app de choferes:** probala en el iPhone con Expo Go cuando el cambio lo amerite (audio, GPS, ofertas).
- **Si cambiás un comportamiento cubierto por un test,** actualizá el test.
- **Al cerrar:** informá qué cambió, qué verificaste y qué quedó pendiente. Actualizá `STATUS.md` y documentá en el PR las excepciones, los cambios de contrato y los pendientes diferidos.
