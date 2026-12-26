# Que el sistema aguante fallas — diseño

Fecha: 2026-12-25. Estado: **aprobado por el usuario (2026-12-25)**.

## Para qué
AirTrack se cambia porque falla seguido. Este trabajo busca que, ante un corte de internet, del servidor, de la base o de las rutas:
- no se pierda ni se duplique ningún pedido;
- la operadora sepa enseguida que hay un corte y qué quedó sin mandar;
- todo vuelva solo, sin que nadie reinicie ni recargue nada;
- ningún chofer pierda su turno ni sume rechazos por una falla nuestra.

Todo sigue en simulación.

## Qué pasa hoy
Ensayo del 2026-12-25 con el servidor real contra la base de tests, cortando la base y reiniciando:

| Falla | Qué pasa hoy | Cómo lo sé |
|---|---|---|
| El chofer acepta y se corta antes de recibir la confirmación | Al reconectar, el teléfono dice "libre" y el servidor le cree. **Le ofrece otro viaje teniendo uno asignado.** | Ensayo |
| Se reinicia el servidor | **La fila de la central se borra.** | Ensayo |
| Entra un pedido apenas vuelve el servidor | Va directo a manual, porque los choferes todavía están reconectando. | Ensayo |
| Una oferta vence con el servidor caído | **Al chofer se le anota un rechazo**, que cuenta para la sanción automática. | Ensayo |
| Se corta la base | La consola sigue diciendo que está en línea. El pedido da error y la operadora tiene que reintentar a mano. | Ensayo |
| La base se cuelga (acepta y no contesta) | "Enviando" sin límite de tiempo. A los 15 s seguía esperando. | Ensayo |
| La conexión muere sin avisar (por ejemplo, se cuelga el router) | La consola puede quedar **congelada diciendo que está en línea**: nadie comprueba que siga viva. | Código |
| El servidor arranca antes que la base | Se cierra y no reintenta. | Código |

Lo que ya anda bien: los pedidos cargados sin internet quedan guardados en la computadora y se mandan al volver, sin duplicarse. Si se caen las rutas, se despacha por distancia en línea recta. Cuando la base vuelve de un corte corto, el servidor se recupera solo en menos de un segundo.

## Qué se hace

### 1. Darse cuenta enseguida
- El servidor manda una señal de vida cada 10 s (`{ t: 'ping' }`) a consolas y teléfonos. Si pasan 25 s sin recibir nada, el cliente corta y reconecta.
- Todo pedido al servidor tiene un límite de 10 s (30 s para audios). Pasado ese tiempo cuenta como "sin conexión".

### 2. Un solo modo de falla
- Si la base no contesta durante 5 s, el servidor deja de atender, espera a que vuelva y arranca de nuevo limpio, dentro del mismo proceso (`main.ts`). Lo mismo si al arrancar la base todavía no está.
- Para la consola y los choferes, "se cayó la base" y "se cayó el servidor" se ven igual: sin conexión, y vuelve solo.
- Un error del servidor (5xx) al cargar un pedido lo guarda en la computadora, igual que la falta de internet.
- `restart: unless-stopped` para la base y las rutas en `docker-compose.yml`: vuelven solas si se caen, y `docker compose stop` las sigue parando.

### 3. Volver sin desorden
- **Fila:** se guarda en la base (migración 010, tabla nueva). Al volver, cada chofer conserva su lugar. Quien no reconecta en 2 minutos, sale.
- **Espera de 15 s al arrancar:** los pedidos entran y se guardan, pero no se ofrecen hasta que los choferes hayan reconectado (tardan hasta 10 s). Después salen en orden: primero los de prioridad, después los más viejos. Los pendientes de antes del corte también se ofrecen, en vez de ir a manual.
- **Viaje en curso:** un chofer con viaje asignado está ocupado aunque su teléfono diga "libre". El servidor le vuelve a mandar el viaje.

### 4. Justicia con los choferes
- Una oferta vencida cuenta como rechazo sólo si **el teléfono la recibió** y el servidor no se reinició en el medio. La recepción se comprueba con la respuesta automática del teléfono a un ping, sin cambios en la app.
- Tocar "Rechazar" cuenta siempre. Ignorar una oferta que sí llegó, también.
- El pedido pasa a manual igual que hoy.

### 5. Lo que ve la operadora
Un cartel fijo, sin sonido ni parpadeo, en claro y en oscuro:

```
Sin conexión desde las 22:14 — reconectando…   3 pedidos guardados en esta computadora: se mandan solos al volver
```

El chofer sigue viendo "Sin conexión", como hoy.

### 6. La "noche de fallas"
Una prueba automática en el simulador, junto a la que ya existe, con hora pico y el reloj acelerado. Entre medio provoca, uno por uno: corte de la base, base colgada, reinicio del servidor, conexión muerta de choferes y rutas caídas. Al final comprueba que:
- cada pedido cargado existe una sola vez, y ninguno quedó trabado;
- ningún chofer tuvo dos viajes a la vez;
- la fila conservó el orden;
- nadie sumó rechazos por una falla;
- todo volvió solo, en menos de 1 minuto después de cada corte.

Los choferes simulados hoy no recuperan su viaje al reconectar. Se corrigen para que se comporten como la app real.

## Opciones evaluadas
- **A. Un solo camino de recuperación (propuesta).** Ante una falla seria el servidor arranca limpio, y ese arranque es el que se hace confiable. Hay menos casos para programar y probar. Costo: un corte de base de más de 5 s desconecta a todos por unos segundos.
- **B. Seguir andando con lo que se pueda ante cada falla.** No se nota tanto un corte corto, pero cada combinación necesita su propio arreglo, y es más fácil mostrar datos viejos como si fueran actuales.
- **C. Dos servidores y base replicada.** Es lo que menos se corta, pero es demasiado para una remisería y depende de dónde se instale. Se puede sumar después.

## Fuera de alcance
- Copias de seguridad y arranque automático del servidor al prender la computadora. Son obligatorios antes de usarlo en serio, y dependen de dónde se instale (en la central o en internet).
- Que los toques del chofer sin señal ("Pasajero a bordo", "Finalizar") se manden solos. Hoy avisa y hay que volver a tocar.
- Abrir o recargar la consola durante un corte: necesita al servidor.
- Seguridad de los accesos: es la parte siguiente.

## Verificación
- Tests de cada regla en core, servidor, consola y app, escritos antes que el código.
- La noche de fallas, sumada a las pruebas de siempre.
- Navegador: cartel de corte en claro y oscuro, a 1440 y 1024 px, cortando el servidor de verdad.
- iPhone, a cargo del usuario: cortar el WiFi con un viaje en curso y ver que vuelve solo.
