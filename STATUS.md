# STATUS — Central

Actualizado: 2026-12-22 (tarde)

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

## En curso — Grupo 2 (rama `SLorenzatti12/paridad-grupo2`), hecho de forma autónoma
- Diseño: `docs/superpowers/specs/2026-12-22-paridad-grupo2-carga-pedido-design.md`. Las decisiones **[a confirmar]** las tomé yo y el usuario todavía no las revisó.
- Plan: `docs/superpowers/plans/2026-12-22-paridad-grupo2-carga-pedido.md`.
- Implementado y revisado:
  - calle y número separados;
  - nota fija por cliente (tabla `client_notes`, migración 005);
  - prioridad (`orders.priority`, primero en la tabla y marca "PRIORIDAD");
  - cantidad de móviles (1 a 5, N pedidos).
- Verificado 2026-12-22:
  - Tests: server 139, console 105, core 56. Typecheck OK.
  - En el navegador: alta con nota, prioridad y 2 móviles. La nota se guardó y vuelve a aparecer con el mismo teléfono.
- También quedó arreglado:
  - `corepack pnpm test` desde la raíz;
  - `dev` del servidor carga `.env` (necesita Node >= 22.9).
- Estado: la PR está abierta. El usuario tiene que revisar el diseño y mergear.

## En curso — Estética de la consola (rama `SLorenzatti12/consola-estetica`, encadenada sobre el Grupo 2), hecho de forma autónoma
- Es sólo CSS (`apps/console/src/styles.css`): no cambia comportamiento.
- **Paleta:** asfalto `#22303c` y ámbar de remís `#e8a317` como único acento. Los colores de estado no se tocaron.
- **Cambios:**
  - números de ancho fijo en tablas y en la barra de estado;
  - encabezados de tabla fijos al hacer scroll;
  - formulario con columna fija de etiquetas;
  - pestañas con subrayado;
  - login rediseñado;
  - foco visible en ámbar.
- Verificado con capturas a 1440 y 1024 px y en la pestaña Administración (sin cambios ahí). Console: 105 tests OK.

## En curso — "Sin candidatos" explicado (rama `SLorenzatti12/sin-candidatos`, encadenada sobre la estética), hecho de forma autónoma
- Al tocar "Asignar" sin candidatos, la consola dice por qué. Ejemplos:
  - "Sin candidatos: 2 ocupados, 4 no cumplen los filtros (Transferencia, Aire acondicionado)";
  - "Sin candidatos: no hay móviles conectados" (cuando la flota está vacía).
- **Implementación:**
  - core: `exclusion()` da el primer motivo; `eligible` se apoya en ella sin cambiar su comportamiento;
  - servidor: `/orders/:id/candidates` devuelve `excluded`.
- Verificado: core 57, server 139, console 105, typecheck OK. Probado contra el servidor real con el simulador. Revisión independiente aprobada.

## Decisiones vigentes
- "Operador" muestra el usuario del operador, porque los operadores no tienen campo nombre. Se copia al crear el pedido.
- La distancia se mide por calle con OSRM. Si OSRM está caído, queda vacía.
- El mapa en otra ventana es la misma consola abierta con `?mapa`.
- En simulación, los pedidos del simulador muestran "admin" como operador (el simulador entra como admin).
- El usuario trabaja solo en el repo: el PR y el merge los hago yo, confirmando antes.

## Pendientes antes de producción
- GPS en segundo plano en la app de choferes. Hoy iOS congela la app y el móvil aparece "sin señal" a los 45 s.
- La prioridad no cambia a quién se le ofrece el viaje. Si tiene que ganar móviles, es un cambio aparte en el despacho.
- La corrida completa de tests puede tener timeouts en la consola si la máquina está cargada (servidor, simulador y Vite andando). Sola pasa.
- El resto de los diferidos está en las descripciones de los PR #2, #3 y del Grupo 2.

## Preguntas para el usuario (necesarias para seguir)
- **Grupo 2:** ¿confirmás las decisiones **[a confirmar]** del diseño (PR #4)? Son:
  - la nota fija se suma a la observación;
  - la prioridad no cambia a qué móvil se ofrece;
  - la cantidad se resuelve como N pedidos;
  - sin conexión, el cambio de la nota no se guarda.
- **Grupo 3 (radio):**
  - ¿"Hablar" tiene que ser voz en vivo (push-to-talk, como una radio) o alcanza con los mensajes de audio que ya existen, mostrados como panel de "últimas llamadas"?
  - ¿Qué cuenta como "llamada" de un móvil: un audio, un botón de "llamar a la central" en la app, o ambos?
- **Grupo 4 (zonas y tarifa):**
  - ¿Cuáles son las zonas de la ciudad (nombres y límites, o un mapa)?
  - ¿Cómo se calcula el importe: tabla zona→zona, por km, o con un mínimo? ¿Hay tarifa nocturna?

## Próximo paso
Mergear en orden #4 → #5 → #6, después de revisarlas. Con las respuestas de arriba, diseñar el Grupo 3.
