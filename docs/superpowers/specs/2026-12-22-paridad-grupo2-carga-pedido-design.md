# Paridad AirTrack — Grupo 2: carga de pedido (diseño)

Fecha: 2026-12-22.

**Estado:** lo diseñé y ejecuté de forma autónoma, mientras el usuario no estaba ("Lo que desees y puedas hacerlo sin mi ayuda hazlo. Documenta todo"). Las decisiones marcadas **[a confirmar]** las tomé yo. Si alguna no coincide con cómo trabajan las operadoras, se cambia.

## Objetivo

Que el formulario "Cargar pedido" tenga lo que las operadoras usan hoy en AirTrack:
- calle y número en campos separados;
- una nota fija por cliente;
- prioridad;
- cantidad de móviles.

## Qué se ve

1. **Calle y Número (altura).** Son dos campos separados en lugar de uno solo de "Dirección". "Buscar" geocodifica `Calle Número`, y el pedido guarda la dirección como siempre (`"Calle Número"`).
   - Al elegir una dirección anterior del cliente, el número final se separa solo. Por ejemplo, "Mitre 100" carga Calle "Mitre" y Número "100".
   - Si se elige un resultado del buscador, la etiqueta completa queda en Calle y Número queda vacío.
2. **Nota fija del cliente.** Al salir del campo Teléfono, si ese número tiene una nota guardada, aparece en el campo "Nota fija del cliente", que es editable.
   - Al cargar el pedido, si la nota cambió, se guarda para ese teléfono. Si se borra, se elimina.
   - La nota se suma al principio de la observación del pedido: `"<nota> · <observación>"`. Así se ve en la tabla (Obs.) y en la oferta de la app del chofer, sin tocar la app. **[a confirmar]**
   - Sin conexión, el cambio de la nota no se guarda (sí va en la observación del pedido). **[a confirmar]**
3. **Prioridad.** Es una casilla "Prioridad" en el formulario.
   - El pedido con prioridad aparece primero en su tabla y lleva una marca visible "PRIORIDAD".
   - El tick procesa primero los pendientes prioritarios.
     - *Nota de implementación:* hoy el tick no reintenta los pendientes viejos, los pasa a manual. Por eso este orden casi no se nota.
     - El efecto real de la prioridad es el orden en las tablas y la marca.
   - No cambia a quién se le ofrece: sigue siendo el móvil con menor ETA. **[a confirmar]** Si la prioridad tiene que ganar móviles antes que otros pedidos, es un cambio aparte en el despacho.
4. **Cantidad de móviles.** Es un número del 1 al 5, con 1 como valor por defecto.
   - Con N > 1 se crean N pedidos iguales, cada uno con su propio id, y a cada observación se le agrega "(móvil k de N)".
   - Cada pedido se despacha por separado, como cualquier otro.
   - Si no hay conexión, los N quedan en la bandeja de salida. **[a confirmar]**

## Datos

- Migración `005_grupo2.sql`:
  - `alter table orders add column priority boolean not null default false;` Los pedidos viejos quedan sin prioridad.
  - `create table client_notes (phone text primary key, note text not null, updated_at timestamptz not null, updated_by text not null);`
- `Order` (core) suma `priority: boolean`.
- `POST /orders` acepta `priority?: boolean`. El valor por defecto es `false`.
- La nota tiene dos rutas, sólo para operadores:
  - `GET /clients/:phone/note` → `{ note: string | null }`;
  - `PUT /clients/:phone/note` con `{ note }`. Hasta 500 caracteres; una nota vacía borra.
  - El teléfono se normaliza a dígitos, igual que en el pedido.

## Enfoques considerados

| Tema | Opciones | Elegida |
|---|---|---|
| Calle y número | A) sólo en la consola, el pedido guarda `address` · B) columnas `street` y `number` en el pedido | **A**: no cambia datos ni servidor. Las zonas del Grupo 4 se calculan por punto, no por calle. |
| Nota fija | A) se suma a la observación al crear · B) campo aparte en el pedido, la consola y la app | **A**: llega a la tabla y al chofer sin tocar la app. Se copia al crear, como el operador. |
| Cantidad | A) N pedidos desde la consola · B) `count` en el servidor | **A**: reutiliza el alta idempotente y la bandeja de salida. Sin cambios en el servidor. |

## Fuera de alcance

- Que la prioridad cambie a quién se le ofrece el viaje.
- Mostrar la prioridad en la app del chofer.
- Editar la nota fija fuera del formulario. No hay pantalla de clientes.
- Identificador de llamadas (caller ID) para completar el teléfono.

## Revisión

- Una sesión vieja de la consola sin el campo de prioridad funciona igual, porque el valor por defecto es `false`.
- La nota es un dato personal del cliente: no va a servicios externos ni a los logs.
