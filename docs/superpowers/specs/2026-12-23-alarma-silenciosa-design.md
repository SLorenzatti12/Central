# Alarma silenciosa del chofer a la central

Aprobado por el usuario el 2026-12-23, con un cambio: sin sirena, "con un cartel en rojo alcanza".

## Para qué
Que un chofer en una situación de inseguridad avise a la central sin que lo note quien está con él.

## Chofer
- Punto chico arriba a la derecha, siempre alcanzable (también sobre una oferta o los mensajes). Se mantiene apretado 2 segundos.
- El teléfono no suena, no vibra ni muestra carteles. El punto cambia de color cuando la central recibió el aviso.
- Sin conexión, el aviso queda guardado en el teléfono (aunque se cierre la app) y se reintenta hasta que la central lo recibe, con la hora en que se apretó.
- Mientras la alerta está abierta no le entran ofertas, porque suenan. Si tenía una sonando, se cierra y el pedido pasa a manual, sin contarle un rechazo.
- El chofer no puede cancelarla: podrían obligarlo.

## Central
- Cartel rojo arriba de todo, en cualquier pestaña: móvil y chofer, hora, viaje en curso, antigüedad de la última posición y "Ver en el mapa". El móvil se ve grande y rojo en el mapa.
- Recuerda no llamarlo ni mandarle audios. El sistema no llama a la policía: decide la operadora.
- "Atendida" registra quién y cuándo. Recién después se puede cerrar, con una nota obligatoria.
- Queda todo en la tabla `alerts`. Una sola alerta abierta por chofer.

## Permisos
Sólo el propio chofer (su conexión) crea la suya; sólo operadores y admin la atienden y cierran.

## Límites
- Funciona con la app abierta en pantalla. En la calle hace falta antes el funcionamiento en segundo plano.
- Sin sirena, si nadie mira la consola la alerta puede pasar inadvertida (decisión del usuario).

## Alternativas descartadas
- Botón rotulado o rojo: delata al chofer.
- Mandarla como mensaje común: se pierde entre los demás y no frena las ofertas.

## Fuera de alcance
Historial de alertas en pantalla, aviso a otros móviles, grabar audio, llamar a la policía.
