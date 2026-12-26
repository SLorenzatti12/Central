# STATUS — Central

Actualizado: 2026-12-25 (resistencia a fallas lista en su rama, sin subir)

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
  - Diseño: `docs/superpowers/specs/2026-12-22-paridad-grupo2-carga-pedido-design.md`. Decisiones confirmadas por el usuario el 2026-12-23.
- **Estética de la consola.** Mergeada en el PR #5 (`32961cb`). Es sólo CSS: paleta asfalto `#22303c` con ámbar `#e8a317`, encabezados fijos, formulario en columnas y login nuevo. Los colores de estado no cambiaron.
- **"Sin candidatos" explicado.** Mergeado en el PR #6 (`534914d`).
  - La consola dice por qué no hay candidatos, por ejemplo "2 ocupados, 4 no cumplen los filtros (…)" o "no hay móviles conectados".
  - Lo resuelven `exclusion()` en core y el campo `excluded` en `/orders/:id/candidates`.
- **Verificado 2026-12-22, en cada rama antes del merge:**
  - Tests: core 57, server 139, console 105. Typecheck OK.
  - Pruebas en el navegador: carga de pedido, estética a 1440 y 1024 px, y "sin candidatos" con el simulador.
  - Sobre `main` después de los merges: core 57, server 139, console 105, driver 57, simulator 11. Typecheck OK.

## Hecho — Grupo 3: panel de radio (PR #8, mergeado a `main`)
- Diseño: `docs/superpowers/specs/2026-12-22-paridad-grupo3-radio-design.md`. Decisiones del usuario: "Hablar" manda audios grabados (no voz en vivo); una llamada es sólo un audio del móvil.
- Último móvil en grande y las últimas 10 llamadas; el audio entrante suena solo y en cola, salvo mientras la operadora graba.

## Hecho — Grupo 4, parte 1: destino e importe
- Diseño: `docs/superpowers/specs/2026-12-23-paridad-grupo4-tarifa-design.md`. La fórmula es del usuario; el resto lo decidí yo y tiene puntos **[a confirmar]**.
- Hecho: destino en el formulario, importe estimado por calle (OSRM), destino e importe en las tablas, tarifa editable en Admin. Migración 006.
- Verificado 2026-12-23: core 65, server 143, console 141, driver 57, simulator 11, typecheck OK; navegador a 1440 y 1024 px con OSRM real (3054 m = $35.970).
- No verificado: "Buscar destino" en el navegador (sólo en tests; ahí probé marcando en el mapa).
- Estado: mergeado a `main` (PR #10).

## Hecho — Privacidad, importe final, alarma y rediseño (PR #11 a #14, mergeados a `main` el 2026-12-23)
- **Logs sin datos personales** (#11). El registro del servidor guarda sólo la ruta, sin tokens, teléfonos ni direcciones.
- **Destino e importe final** (#12). Diseño: `docs/superpowers/specs/2026-12-23-importe-final-design.md`. Migración 007.
  - El chofer ve destino e importe estimado recién al aceptar; al finalizar, un importe por GPS (reemplazado: ver tickera en Decisiones).
- **Alarma silenciosa** (#13). Diseño: `docs/superpowers/specs/2026-12-23-alarma-silenciosa-design.md`. Migración 008.
  - Chofer: botón grande con ⚠️ al lado de LIBRE, 2 s apretado (era un punto arriba; cambiado tras la prueba). Central: cartel rojo sin sonido, "Atendida" y cierre con nota.
- **Rediseño de la consola** (#14). Diseño: `docs/superpowers/specs/2026-12-23-consola-rediseno-design.md`.
  - Todo en una pantalla, Sanciones en su pestaña, mapa aparte a todo el ancho, y número o patente en el mapa.
  - Las direcciones buscadas quedan en calle y altura ("Belgrano" / "1500"). Se sacó el pitido de despacho manual.
- Verificado 2026-12-23 sobre las cuatro juntas: core 72, driver 64, console 161, server 158 (1 salteado: OSRM real), simulator 11, typecheck OK; navegador de 960 a 1920 px con servidor real.

## Hecho — Tickera y formularios (PR #15 a #17, mergeados a `main` el 2026-12-23)
- **Tickera** (#15): el chofer ya no recibe un importe final nuestro. **Importe opcional** (#17, migración 009): al finalizar puede cargar lo que marcó; se ve en Finalizados, columna "Tickera".
- **Formularios** (#16): Choferes, Autos, Lugares, Parámetros y Sanciones con la misma ficha; si no pueden cargar, avisan y reintentan solos.
- Verificado 2026-12-23: core 72, driver 63, console 162, server 161 (1 salteado), simulator 11, typecheck OK; consola en el navegador de 960 a 1920 px; la app empaqueta para iOS.
- Probado por el usuario en el iPhone el 2026-12-23: oferta de 15 s, tickera, alarma y radio con micrófono. Todo OK.

## Hecho — Botón de alarma y modo oscuro (PR #18 y #19, mergeados a `main` el 2026-12-23)
- **Alarma** (#18): botón grande con ⚠️, al lado de LIBRE y en el mismo lugar en todas las pantallas. **Modo oscuro** (#19): se recuerda por computadora y el mapa aparte cambia junto.
- Botón nuevo probado por el usuario en el iPhone: OK. No verificado: en oscuro, el cartel rojo de alarma.

## Hecho — Aviso al salir de la app (PR #20)
- Al salir de la app, el móvil queda "sin señal" en el acto y no recibe ofertas; al volver se reconecta y lo avisa. Etiqueta "Destino (si lo dice)". Diseño: `docs/superpowers/specs/2026-12-23-salir-de-la-app-design.md`.
- Verificado 2026-12-23: core 73, driver 65, console 163, server 162 (1 salteado), simulator 11, typecheck OK. Probado por el usuario en el iPhone: OK.

## Hecho en la rama `SLorenzatti12/aguantar-fallas` (local, sin PR) — Aguantar fallas
- Diseño aprobado: `docs/superpowers/specs/2026-12-25-aguantar-fallas-design.md`. Migración 010 (fila guardada).
- El servidor se recupera solo si la base se corta o se cuelga; la fila y los viajes sobreviven a un reinicio; la consola avisa el corte y manda sola los pedidos guardados; la app y la consola detectan una conexión muerta en 25 s.
- Verificado 2026-12-25: core 73, driver 68, console 172, server 178 (1 salteado), simulator 15, typecheck OK. Ensayo "noche de fallas" (`apps/simulator/src/faults.test.ts`): cinco fallas en hora pico, 10 corridas seguidas bien. En el navegador: servidor muerto, base apagada y dos pedidos cargados durante el corte, que llegaron una sola vez.
- No verificado: iPhone (cortar el WiFi con un viaje en curso; que el teléfono confirme la oferta).

## Decisiones vigentes
- Una oferta vencida cuenta como rechazo sólo si le llegó al teléfono (usuario, 2026-12-25).
- GPS en segundo plano: postergado (usuario, 2026-12-23). Alcanza con la pantalla prendida mientras la app está a la vista; al salir se pierde la señal, igual que hoy.
- Destino: opcional, muchas veces el pasajero se lo dice sólo al chofer. No se le pide al chofer que lo cargue (usuario, 2026-12-23).
- Zonas: no se hacen. Sólo servían para saber a dónde va el viaje, y eso lo da el destino (usuario, 2026-12-23). Con esto el Grupo 4 queda completo.
- Carga de pedido (usuario, 2026-12-23): la nota fija se suma a la observación; la prioridad no cambia a qué móvil se ofrece; pedir N móviles crea N pedidos; sin conexión, el cambio de la nota no se guarda.
- Importe: por ley, cada auto lleva una tickera con odómetro y **se cobra lo que ella marca** (usuario, 2026-12-23). El nuestro es un estimado, para contestar cuánto saldría un viaje.
  - Al finalizar, el chofer ve "Cobrá lo que marca la tickera". El cálculo por GPS queda sólo en Finalizados, como "Según GPS".
- Consola: jornadas de 8 h o más; colores de poco brillo, nada que titile sin parar y sin pitidos (usuario, 2026-12-23). El despacho manual avisa sólo a la vista.
- Alarma silenciosa: sin sirena en la central, alcanza con el cartel rojo (usuario, 2026-12-23).
- "Operador" muestra el usuario del operador, porque los operadores no tienen campo nombre. Se copia al crear el pedido.
- La distancia se mide por calle con OSRM. Si OSRM está caído, queda vacía.
- El mapa en otra ventana es la misma consola abierta con `?mapa`.
- En simulación, los pedidos del simulador muestran "admin" como operador (el simulador entra como admin).
- La oferta al chofer vence a los 15 s (pedido del usuario, 2026-12-23). Se cambia en Admin → "Segundos de oferta" (mínimo 15). La operadora sigue teniendo 60 s para contestar "¿está en la fila?" (`STALE_PENDING_MS`).
- Tarifa (confirmada por el usuario, 2026-12-23): bajada de bandera $2200, que es el mínimo, + $1100 por cuadra de 100 m; la empezada, al 70% (provisorio). Sin nocturna ni diferencia por zona.
- El usuario trabaja solo en el repo: el PR y el merge los hago yo, confirmando antes.

## Pendientes antes de producción
- Copias de seguridad y arranque automático del servidor: dependen de dónde se instale (en la central o en internet), a decidir por el usuario.
- La subida de audios desde la app no tiene límite de tiempo (el diseño pedía 30 s).
- Fuera de la app no hay señal, ni alarma silenciosa, ni recorrido para el "Según GPS" (ver GPS en Decisiones).
- La corrida completa de tests puede tener timeouts en la consola si la máquina está cargada (servidor, simulador y Vite andando). Sola pasa.
- El resto de los diferidos está en las descripciones de los PR #2, #3 y #4.

## Próximo paso
Que el usuario autorice subir y mergear la rama, y la pruebe en el iPhone. Después sigue la seguridad de los accesos: límite de intentos, vencimiento de sesión y el mismo chofer en dos teléfonos.
