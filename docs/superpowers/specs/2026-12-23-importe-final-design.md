# Importe final por recorrido real

> **Cambio del usuario, 2026-12-23:** por ley, cada auto lleva una tickera con odómetro y tarifa cargada, y **se cobra lo que ella marca**. El importe por GPS de este documento ya no es el que vale:
> - al finalizar, el chofer ve "Cobrá lo que marca la tickera" (o "Ya está pago: no cobrar"), sin ningún número nuestro;
> - el cálculo por GPS no se le envía; queda en la consola, en Finalizados, como "Según GPS", de referencia;
> - el estimado al cargar sigue igual: sirve para contestar cuánto saldría un viaje.
> - al finalizar, el chofer puede cargar lo que marcó la tickera; es **opcional** (usuario, 2026-12-23). Vacío, "Listo" sólo cierra; si no se puede guardar, avisa y deja cerrar igual. En un viaje prepago no se pide.
> - se guarda en `orders.meter_fare` (`POST /driver/orders/:id/meter`): sólo el chofer de ese viaje ya terminado, en pesos enteros. La consola lo muestra en Finalizados, columna "Tickera".

Aprobado por el usuario el 2026-12-23: "Lo calcula el sistema con el recorrido real por GPS, y el chofer lo ve al finalizar […] Si el GPS se corta, ese tramo se completa por calle."

## Qué hace
- Al cargar el pedido el importe es un estimado (no cambia). Al tocar "Finalizar viaje", el servidor calcula el importe final y lo guarda aparte (`orders.final_fare`); el estimado se conserva.
- Recorrido: los puntos GPS desde "Pasajero a bordo" hasta "Finalizar viaje", con la misma tarifa (`fareFor`).
- El chofer ve "Viaje finalizado", el importe y la forma de pago hasta tocar "Listo". Si es prepago: "Ya está pago: no cobrar".

- La consola suma "Últimos finalizados" (cerrado por defecto): los últimos 20 viajes con estimado y final. **[a confirmar]** Lo agregué yo: sin eso, la central no tenía dónde ver el importe que vale.

## Reglas de medición (decisión mía)
- Un punto suma sólo si está a 20 m o más del último que sumó: el GPS "baila" con el auto parado.
- Un salto a más de 40 m/s (144 km/h) se descarta: es un error del GPS.
- Más de 45 s sin puntos (el mismo límite de "sin señal") es un corte: ese tramo se mide por calle con OSRM. Si OSRM no responde, en línea recta.
- Si el corte es al empezar, el tramo sale de la dirección de origen del pedido.
- Sin ningún punto GPS no hay importe final (`null`): el chofer ve el estimado, dicho como estimado, o "consultá a la central". Un error al calcular nunca impide finalizar el viaje.

## Alternativas descartadas
- Que lo cargue el chofer: el usuario eligió el cálculo automático.
- Ajustar todo el recorrido a las calles (OSRM match): más exacto en las esquinas, pero depende de OSRM en cada viaje.

## Fuera de alcance
Total recaudado por turno; tiempo de espera; corregir el importe a mano.
