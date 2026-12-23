# STATUS — Central

Actualizado: 2026-12-23 (destino e importe para el chofer)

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
- **Grupo 1 (mapa y tablas).** Mergeado a `main` en el PR #3 (`6b1f516`).
  - Casita con dirección, línea móvil→pedido y mapa en otra ventana (`?mapa`).
  - Columnas Distancia, Salida y Operador, y la operadora en la barra.
- **Grupo 2 (carga de pedido).** Mergeado a `main` en el PR #4 (`988fa17`). Lo hice de forma autónoma.
  - Calle y número separados.
  - Nota fija por cliente: tabla `client_notes`, migración 005.
  - Prioridad: `orders.priority`; el pedido va primero en la tabla con la marca "PRIORIDAD".
  - Cantidad de móviles: de 1 a 5, se cargan N pedidos.
  - Diseño: `docs/superpowers/specs/2026-12-22-paridad-grupo2-carga-pedido-design.md`. El usuario todavía no revisó las decisiones **[a confirmar]**.
  - También quedaron andando `corepack pnpm test` desde la raíz y el `dev` del servidor con `.env` (necesita Node >= 22.9).
- **Estética de la consola.** Mergeada en el PR #5 (`32961cb`). Es sólo CSS: paleta asfalto `#22303c` con ámbar `#e8a317`, encabezados fijos, formulario en columnas y login nuevo. Los colores de estado no cambiaron.
- **"Sin candidatos" explicado.** Mergeado en el PR #6 (`534914d`).
  - La consola dice por qué no hay candidatos, por ejemplo "2 ocupados, 4 no cumplen los filtros (…)" o "no hay móviles conectados".
  - Lo resuelven `exclusion()` en core y el campo `excluded` en `/orders/:id/candidates`.
- **Verificado 2026-12-22, en cada rama antes del merge:**
  - Tests: core 57, server 139, console 105. Typecheck OK.
  - Pruebas en el navegador: carga de pedido, estética a 1440 y 1024 px, y "sin candidatos" con el simulador.
  - Sobre `main` después de los merges: core 57, server 139, console 105, driver 57, simulator 11. Typecheck OK.

## Hecho — Grupo 3: panel de radio
- Diseño aprobado: `docs/superpowers/specs/2026-12-22-paridad-grupo3-radio-design.md`. Plan: `docs/superpowers/plans/2026-12-22-paridad-grupo3-radio.md`.
- Decisiones del usuario: "Hablar" manda audios grabados (no voz en vivo); una llamada es sólo un audio del móvil.
- Hecho, sólo en la consola:
  - panel "Radio" arriba del formulario, con el último móvil en grande y las últimas 10 llamadas;
  - el audio entrante suena solo y en cola, y no suena mientras la operadora graba;
  - aviso "Activar sonido" si el navegador lo bloquea;
  - botón "Hablar a Móvil N", de mantener apretado.
- Verificado 2026-12-22:
  - console 134 tests, typecheck OK; revisiones por tarea y revisión final con un arreglo, todo aprobado;
  - en el navegador con el simulador: la llamada aparece y suena, y "Hablar" le llega al móvil; la ventana chica (1024 px) se ve bien.
- No verificado: "Activar sonido" en un navegador real (Chromium automático no bloquea el sonido), ni la grabación con micrófono real.
- Estado: mergeado a `main` (PR #8).

## Hecho — Grupo 4, parte 1: destino e importe
- Diseño: `docs/superpowers/specs/2026-12-23-paridad-grupo4-tarifa-design.md`. La fórmula es del usuario; el resto lo decidí yo y tiene puntos **[a confirmar]**.
- Hecho: destino en el formulario, importe estimado por calle (OSRM), destino e importe en las tablas, tarifa editable en Admin. Migración 006.
- Verificado 2026-12-23: core 65, server 143, console 141, driver 57, simulator 11, typecheck OK; navegador a 1440 y 1024 px con OSRM real (3054 m = $35.970).
- No verificado: "Buscar destino" en el navegador (sólo en tests; ahí probé marcando en el mapa).
- Estado: mergeado a `main` (PR #10).

## En curso — destino e importe para el chofer
- Rama `SLorenzatti12/chofer-destino`, commit local, sin PR. Aprobado por el usuario el 2026-12-23.
- El chofer ve destino e importe estimado recién al aceptar; la oferta no los lleva. Con el pasajero a bordo, el mapa marca el destino. Si es prepago dice "Ya está pago: no cobrar".
- Verificado: core 65, driver 60, server 144 (1 salteado: OSRM real), console 141, simulator 11, typecheck OK. No probado en el iPhone.

## Decisiones vigentes
- Zonas: sólo sirven para saber a dónde va el viaje; no cambian el precio ni el despacho (usuario, 2026-12-23).
- Importe: al cargar es un estimado; el que vale es el del viaje final (usuario, 2026-12-23). Falta diseñar cómo se calcula.
- "Operador" muestra el usuario del operador, porque los operadores no tienen campo nombre. Se copia al crear el pedido.
- La distancia se mide por calle con OSRM. Si OSRM está caído, queda vacía.
- El mapa en otra ventana es la misma consola abierta con `?mapa`.
- En simulación, los pedidos del simulador muestran "admin" como operador (el simulador entra como admin).
- La oferta al chofer vence a los 15 s (pedido del usuario, 2026-12-23). Se cambia en Admin → "Segundos de oferta" (mínimo 15). La operadora sigue teniendo 60 s para contestar "¿está en la fila?" (`STALE_PENDING_MS`).
- Tarifa (confirmada por el usuario, 2026-12-23): bajada de bandera $2200, que es el mínimo, + $1100 por cuadra de 100 m; la empezada, al 70% (provisorio). Sin nocturna ni diferencia por zona.
- El usuario trabaja solo en el repo: el PR y el merge los hago yo, confirmando antes.

## Pendientes antes de producción
- GPS en segundo plano en la app de choferes. Hoy iOS congela la app y el móvil aparece "sin señal" a los 45 s.
- La prioridad no cambia a quién se le ofrece el viaje. Si tiene que ganar móviles, es un cambio aparte en el despacho.
- La corrida completa de tests puede tener timeouts en la consola si la máquina está cargada (servidor, simulador y Vite andando). Sola pasa. El e2e del simulador (240x) también falla con la CPU ocupada (`e2e.test.ts:127`), igual con ofertas de 15 o de 60 s.
- El resto de los diferidos está en las descripciones de los PR #2, #3 y #4.

## Preguntas para el usuario (necesarias para seguir)
- **Grupo 2:** ¿confirmás las decisiones **[a confirmar]** del diseño (PR #4)? Son:
  - la nota fija se suma a la observación;
  - la prioridad no cambia a qué móvil se ofrece;
  - la cantidad se resuelve como N pedidos;
  - sin conexión, el cambio de la nota no se guarda.
- **Grupo 4 (zonas y tarifa):**
  - ¿Alcanza con el destino cargado, o hacen falta además zonas con nombre?
  - Importe final: ¿lo calcula el sistema con el recorrido, o lo carga el chofer?
- **Alarma silenciosa del chofer** (pedida el 2026-12-23): falta aprobar el diseño.

## Próximo paso
Probar la radio con micrófono real y la oferta de 15 s en el iPhone. Diseñar la alarma silenciosa y el importe final.
