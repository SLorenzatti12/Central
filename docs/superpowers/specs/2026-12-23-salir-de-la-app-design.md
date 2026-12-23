# Qué pasa cuando el chofer sale de la app

Aprobado por el usuario el 2026-12-23 ("Tomo tus propuestas").

## Para qué
Fuera de la app el teléfono la congela. La central tardaba hasta 45 s en notarlo, y una oferta en ese rato podía vencerse sin que el chofer la viera y sumarle para la sanción automática.

## Qué hace
- Al salir de la app o bloquear el teléfono, la app avisa (`away`) y el móvil queda "sin señal" en el acto: no recibe ofertas. Conserva su lugar en la fila; en un pedido en persona la operadora confirma si está, como con cualquier móvil sin señal.
- Al volver se reconecta enseguida y muestra "Saliste de la app: la central no te veía".
- Vuelve a tener señal con la próxima posición o al reconectarse.
- Si el aviso no llega a salir, sigue valiendo el límite de 45 s.

## Alternativas
- **GPS en segundo plano:** postergado por el usuario. Con la app a la vista la pantalla ya no se apaga, y el sistema actual también pierde la señal al salir. Si se retoma: Expo Go no lo permite (hace falta una app propia), hay que probarlo en Android, y las ofertas tienen que sonar como notificación.
- **Cortar la conexión al salir:** más simple, pero un móvil desconectado se saltea en los pedidos en persona y perdería el turno estando en la central.

## Destino
Muchas veces el pasajero se lo dice sólo al chofer. Sigue siendo opcional (etiqueta "Destino (si lo dice)") y al chofer no se le pide nada (usuario, 2026-12-23).
