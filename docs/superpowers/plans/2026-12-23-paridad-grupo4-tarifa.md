# Grupo 4, parte 1 — Destino e importe: plan

**Spec:** `docs/superpowers/specs/2026-12-23-paridad-grupo4-tarifa-design.md`

## Restricciones
- El servidor calcula el importe; la consola sólo lo muestra. Pesos enteros.
- Un fallo del cálculo nunca impide crear ni despachar el pedido.
- `import type` desde `@central/core` en la consola; estilos en `styles.css`.

## Tareas
- [x] **1. core:** `fareFor(meters, cfg)` en `fare.ts`; config y campos nuevos. Tests: 0 m = 2200; 100 = 3300; 101 = 4070; 350 = 6270; valores de config distintos.
- [x] **2. servidor:** migración 006, repo, `POST /fare`, `POST /orders` y config de admin. Tests: importe guardado; OSRM caído, error y destino fuera de la ciudad → `null` con el pedido creado; `fare` del cliente ignorado o rechazado; cambio de tarifa no toca pedidos viejos.
- [x] **3. consola:** destino, estimación, mapa, columna y parámetros. Tests: búsqueda y marca de destino; una respuesta vieja no pisa a la nueva; sin punto de destino no pide importe; pedido sin importe se carga igual.
- [x] **4. cierre:** todos los tests, typecheck, navegador (1440 y 1024 px), STATUS.
