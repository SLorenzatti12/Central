# STATUS — Central

Actualizado: 2026-12-22

## Objetivo y alcance
Reemplazar AirTrack, el sistema de despacho que usa hoy la remisería, que falla seguido. Todavía no hay piloto: todo corre en simulación.

La meta actual es igualar las funciones de AirTrack que más se usan, en cuatro grupos y en este orden:
1. Mapa y tablas.
2. Carga de pedido: calle y número separados, nota fija por cliente, prioridad y cantidad de móviles.
3. Panel de radio: últimas llamadas de los móviles, la última en grande y un botón "Hablar".
4. Zonas y tarifa: zona, zona destino e importe.

## Hecho
- **Fase 1** (servidor, consola, app de choferes y simulador). Mergeada a `main` en los PR #1 y #2.
  - Prueba en el iPhone con Expo Go: OK (oferta, viaje completo, vencimiento de la oferta, modo avión, audio en ambos sentidos).

## En curso — Grupo 1 (rama `SLorenzatti12/paridad-airtrack`)
- Diseño: `docs/superpowers/specs/2026-12-22-paridad-grupo1-mapa-tablas-design.md`.
- Plan: `docs/superpowers/plans/2026-12-22-paridad-grupo1-mapa-tablas.md`.
- Avance por tarea (cambios locales, todavía sin PR):
  - **Task 1 (core):** commit `ffd4b57`, revisada OK.
  - **Task 2 (server):** commit `fb28f02`, migración 004, revisada OK. Server 131 tests OK.
  - **Task 3 (consola, columnas):** commit `e4a34d0`, revisada OK.
  - **Task 4 (consola, mapa):** commit `2aa8efd`, revisada OK.
  - Revisión final + arreglos (`6980fd3`, aviso de conexión en el mapa aparte) y fix de la clase de la línea.
  - Verificado 2026-12-22: core 56, server 132 (con OSRM real), console 84, simulator 11, driver 57; typecheck OK.
  - Probado en navegador (Chromium, 1440 y 1024 px) con simulador: casita con dirección, línea punteada, Distancia/Salida/Operador, "Operadora: admin", ventana `?mapa` hereda la sesión y sin sesión muestra el login.
  - Sin PR todavía.

## Decisiones vigentes
- "Operador" muestra el usuario del operador, porque los operadores no tienen campo nombre. Se copia al crear el pedido.
- La distancia se mide por calle con OSRM. Si OSRM está caído, queda vacía.
- El mapa en otra ventana es la misma consola abierta con `?mapa`.
- En simulación, los pedidos del simulador muestran "admin" como operador (el simulador entra como admin).
- El usuario trabaja solo en el repo: el PR y el merge los hago yo, confirmando antes.

## Pendientes antes de producción
- GPS en segundo plano en la app de choferes. Hoy iOS congela la app y el móvil aparece "sin señal" a los 45 s.
- Explicar en la consola por qué un pedido queda "Sin candidatos" (por ejemplo, porque los filtros no coinciden con ningún móvil).
- El script raíz `pnpm test` falla si no hay `pnpm` global (usa `pnpm` sin corepack); correr por paquete.
- El servidor no carga `.env`: exportar `OSRM_URL` antes de `dev` (si no, la distancia queda vacía).
- El resto de los diferidos está en la descripción del PR #2.

## Próximo paso
PR del Grupo 1 a `main` (a confirmar) y después diseño del Grupo 2 (carga de pedido).
