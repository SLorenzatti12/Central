# Paridad con AirTrack — Grupo 1: mapa y tablas

Fecha: 2026-12-22 · Estado: para aprobación

## Por qué

Las operadoras usan todos los días estas funciones de AirTrack. Si faltan, el cambio al sistema nuevo se siente como una pérdida. El grupo 1 es lo más visible y lo que menos depende de reglas del negocio. Primero de cuatro grupos: 1 mapa y tablas, 2 carga de pedidos, 3 radio, 4 zonas y tarifa.

## Qué se construye

1. **Casita en el mapa.** Cada pedido activo se dibuja como una casita, no como un círculo. Lleva la dirección como etiqueta permanente al lado. El color sigue la regla actual: verde si es manual, gris si no.
2. **Línea móvil → pedido.** Con el pedido en `assigned` o `en_route`, se dibuja una línea del móvil asignado hasta la casita. Desaparece en `on_board`.
3. **Mapa en otra ventana.** Un botón "Abrir mapa en otra ventana" abre una página de la consola que muestra solo el mapa: móviles, pedidos, líneas y zona de la central.
   - Usa su propia conexión en vivo al servidor, así que se recupera sola si la otra ventana se cierra o se recarga.
   - Usa la sesión ya iniciada: no pide login de nuevo.
4. **Columnas nuevas en la tabla de activos.** Se suman a las de hoy:
   - **Distancia:** metros por calle del móvil al punto de búsqueda, medidos al ofrecer el viaje. Se muestra en km con un decimal, por ejemplo "1,3 km".
   - **Salida:** la hora HH:MM en que el chofer tocó "Voy en camino".
   - **Operador:** quién cargó el pedido. Vacío si lo creó el sistema o el simulador.
   - La tabla de despacho manual suma solo **Operador**. Distancia y salida todavía no existen ahí.
5. **Operadora en la barra de estado.** Muestra el nombre de quien tiene la consola abierta.

## Enfoques considerados

| Decisión | Opciones | Elegida |
|---|---|---|
| Mapa en 2.º monitor | A) página aparte con su propia conexión · B) la ventana principal le pasa los datos | **A**: cada ventana se recupera sola; con B, si la principal se cuelga, el mapa se congela |
| Distancia | A) por calle, con el mismo OSRM que calcula los ETA (pedir `annotations=duration,distance`) · B) línea recta en la consola | **A**: la línea recta es justamente el error del sistema actual |

Elegidas por el usuario (opción recomendada).

## Datos

- El pedido suma 3 datos, guardados en el servidor y enviados a la consola:
  - `distanceM`: metros, se guarda al ofrecer el viaje;
  - `startedAt`: se guarda en el paso `start_route`;
  - `createdByName`: nombre del operador, copiado al crear el pedido para que quede aunque después se renombre el operador.
- El login de operador devuelve el nombre del operador para la barra de estado.
- Los pedidos que ya existen quedan con esos campos vacíos.

## No objetivos

- Columna de zona. Va con el grupo 4.
- Rutas dibujadas por calle. La línea es recta, solo para unir visualmente móvil y pedido.
- Varias ventanas de mapa sincronizadas entre sí. Cada una es independiente.

## Queda a criterio del builder

- El dibujo de la casita (SVG o ícono simple) y el estilo de la línea.
- Cómo pasa la sesión a la página del mapa.
- Si la distancia no está disponible porque OSRM cayó y se usó la estimación por línea recta, mostrarla igual con la estimación o dejarla vacía. Sugerido: vacía.
