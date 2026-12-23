# Paridad AirTrack — Grupo 4, parte 1: destino e importe (diseño)

Fecha: 2026-12-23.

**Estado:** la fórmula la definió el usuario. El resto lo diseñé y ejecuté de forma autónoma ("Avanza con lo que mas puedas"). Las decisiones **[a confirmar]** las tomé yo. Las zonas son la parte 2: faltan sus nombres y límites, y no cambian el precio.

## Objetivo

Que la operadora pueda cargar a dónde va el viaje y decirle al cliente cuánto sale.

## Fórmula (definida por el usuario)

- Bajada de bandera: $2200. Es también el mínimo.
- $1100 por cada cuadra completa de 100 m.
- La cuadra empezada se cobra al 70% de una cuadra, sea cual sea su largo. El 70% es provisorio.
- No hay tarifa nocturna ni diferencia por zona.
- Ejemplo: 350 m = 2200 + 3 × 1100 + 0,7 × 1100 = **$6270**.

Los tres valores ($2200, $1100, 70%) se editan en Administración → Parámetros. Los 100 m quedan fijos.

## Qué se ve

1. **Formulario.** Campo "Destino", opcional, con "Buscar destino" y "Marcar destino en el mapa". El destino se ve en el mapa como un punto negro (el origen es rojo).
2. **Importe estimado.** Con origen y destino marcados: "Importe estimado: $6.270 · 0,4 km". Mientras se calcula: "Calculando importe…". Si no se puede: "Importe sin calcular".
3. **Tablas.** Destino e importe van en una segunda línea, debajo de la dirección ("→ Terminal · $ 6.270"). Probé una columna aparte, pero dejaba "Cancelar" fuera de la vista.

## Reglas

- La distancia es la del recorrido por calle entre origen y destino (OSRM). No incluye el viaje del móvil hasta el pasajero. **[a confirmar]**
- El importe es una estimación previa: no cambia si el chofer toma otro camino. **[a confirmar]**
- Lo calcula siempre el servidor y se copia al crear el pedido. Cambiar la tarifa después no cambia los pedidos ya cargados.
- El pedido nunca se frena por el importe. Queda sin importe si OSRM no responde, si no hay punto de destino o si el destino está fuera de la ciudad (el mapa de calles podría dar una distancia falsa). No se estima en línea recta, porque daría un precio menor al real.
- Con varios móviles, cada pedido lleva el importe completo de un viaje.
- El chofer todavía no ve destino ni importe. **[a confirmar]** Mostrar el destino en la oferta puede hacer que rechacen viajes cortos.

## Datos

- Migración `006_destino_importe.sql`: columnas opcionales `destination`, `dropoff_lat`, `dropoff_lon` y `fare` (pesos enteros) en `orders`.
- `Order` suma `destination`, `dropoff` y `fare`, los tres anulables.
- `DispatchConfig` suma `fareBase`, `fareBlock` y `farePartialPct`.
- `POST /orders` acepta `destination` y `dropoff`. No acepta `fare`.
- `POST /fare` con `{ pickup, dropoff }` → `{ fare, distanceM }`, sólo operadores. Es POST para que las coordenadas no queden en la URL ni en los logs.

## Fuera de alcance

- Zonas y zona destino (parte 2).
- Importe manual, descuentos, viajes a otras ciudades, totales por turno.
