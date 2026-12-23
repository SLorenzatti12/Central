# Plan: importe final y alarma silenciosa

**Specs:** `docs/superpowers/specs/2026-12-23-importe-final-design.md` y `docs/superpowers/specs/2026-12-23-alarma-silenciosa-design.md`.
**Ejecución:** en esta sesión, con TDD. Importe final en `SLorenzatti12/chofer-destino`; alarma en `SLorenzatti12/alarma-silenciosa`, encima.

## Tarea 1 — Importe final
- core `track.ts`: `metersBetween(a, b)` (sale de `eta.ts`) y `measureTrack(points) → { meters, gaps }`, con tests de parado, salto, corte y recta.
- core: `Order.finalFare`; `finish` lleva `finalFare`; `TripInfo` suma `finalFare`.
- server: migración `007_importe_final.sql`; `Dispatcher.trip` calcula antes de finalizar. Tests: recorrido normal, corte con OSRM, corte sin OSRM, sin puntos, error al leer el recorrido.
- driver: `done` en el estado y panel "Viaje finalizado".

## Tarea 2 — Alarma, servidor
- core: `Alert`, `Movil.alert`, exclusión `'alert'`, mensajes `alert` y su validación.
- server: migración `008_alertas.sql`, `repos/alerts.ts`, `Dispatcher.alert()`, `routes/alerts.ts` (`/alerts/:id/ack`, `/alerts/:id/close`), alertas en el snapshot, reanudación al reconectar.
- Tests: aviso repetido = una alerta; cierra la oferta sin rechazo; no recibe ofertas ni asignación manual; permisos; cerrar exige atender y nota; sobrevive a un reinicio.

## Tarea 3 — Alarma, consola
- `Alerts.tsx`, `live.alerts`, móvil rojo y centrado del mapa, texto de "sin candidatos".

## Tarea 4 — Alarma, app de choferes
- Estado `alertAt`/`alert`, guardado en el teléfono, reintento cada 5 s, punto de 2 s.

## Tarea 5 — Verificación
Typecheck, todos los tests, navegador a 1440 y 1024 px con servidor real, `STATUS.md`.
