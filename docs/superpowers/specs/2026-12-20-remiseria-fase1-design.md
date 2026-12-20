# Sistema de despacho para remisería — Fase 1: consola del operador + app de choferes

Fecha: 2026-12-20 · Estado: borrador para aprobación

## 1. Intención y por qué

La remisería usa un sistema antiguo que falla seguido: se cierra solo, pierde pedidos que no consiguen chofer, el audio operador↔chofer se cae, la app de choferes marca "sin señal" si el chofer usa WiFi, el mapa está desactualizado y la asignación por línea recta manda choferes que tardan más de lo necesario. El problema de fondo es que **sólo un ingeniero heredado puede tocar el sistema, y nadie se anima a cambiar nada por miedo a romperlo**.

Se reemplaza por partes. La Fase 1 reemplaza la **consola del operador** y la **app de choferes**. Telefonía, contestador "Automático", app de clientes y facturación quedan para fases siguientes.

**Éxito** = un turno completo opera sin perder pedidos, sin reinicios, con despacho por calles reales, y cualquier desarrollador TypeScript puede leer, testear y cambiar el sistema.

## 2. Objetivos, no-objetivos, anti-objetivos

**Objetivos (Fase 1)**
- Consola web del operador: carga de pedidos, mapa en vivo, despacho automático y manual, mensajería, sanciones, cierre de turno.
- App nativa de choferes: login, LIBRE/OCUPADO, recibir/aceptar/rechazar viajes, audios, GPS en segundo plano, funciona con WiFi o datos y se reconecta sola.
- Simulador: choferes y pedidos virtuales para probar y para capacitar operadores.

**No-objetivos (fases futuras)**
- Integración con telefonía IP y contestador "Automático".
- App de clientes.
- Facturación a empresas/ART, caja, reportes contables.
- Migración de datos del sistema viejo (salvo, opcionalmente, lugares precargados y direcciones frecuentes si se pueden exportar).

**Anti-objetivos (sería un fracaso aunque "funcione")**
- Que un pedido desaparezca sin que nadie lo vea.
- Un sistema que sólo su autor entiende: lógica escondida, sin tests, sin documentación.
- Que dependa de PCs potentes o de un internet perfecto en la central.
- Usarlo con choferes y clientes reales antes de validarlo en simulación.

## 3. Restricciones

- **Hardware viejo** en la central → la consola debe ser liviana y correr en un navegador.
- **Microcortes de internet** en la central → el servidor vive en la nube (VPS); los choferes siguen conectados por datos móviles durante un corte en la central; la consola se reconecta sola y recupera el estado completo al volver.
- **Transición por turnos**, empezando por el turno noche, con choferes que tienen ambas apps instaladas. Un turno opera entero en un sistema; nunca conviven los dos sistemas en el mismo turno.
- **Por ahora todo en simulación**: nada se instala en la central ni en teléfonos de choferes hasta que se decida.
- La app de choferes hoy se instala sólo en la central; la nueva se distribuye de forma controlada (APK/canal interno), no en tienda pública. *(Decisión del builder si cambia.)*

## 4. Enfoques considerados

| Enfoque | A favor | En contra |
|---|---|---|
| **A. Servidor propio TypeScript + Postgres** (elegido) | Despacho en código propio, testeable; un solo lenguaje; sin proveedor externo; ataca la dependencia de una persona | Más código inicial (auth, audios) |
| B. Supabase + servicio de despacho | Menos código (auth, realtime, storage resueltos) | Lógica repartida, dependencia y costo de proveedor |
| C. SaaS de despacho existente | Lo más rápido | Sin control; se cambia dependencia de una persona por dependencia de una empresa |

**Elegido: A**, por el usuario, porque el problema raíz es la mantenibilidad.

Decisiones derivadas de los problemas (no opcionales):
- **App de choferes nativa (React Native / Expo)**: una web no mantiene GPS en segundo plano.
- **OpenStreetMap + OSRM autoalojado** para rutas por calles reales con sentido de circulación; sin costo por consulta; el mapa lo pueden corregir ellos.
- **Consola en navegador** (React) con mapa (MapLibre o Leaflet) y actualizaciones en tiempo real (WebSocket).

## 5. Qué hace el sistema (decidido con el usuario)

### 5.1 Carga de pedidos (consola)
- Campos: dirección + altura, observación opcional (ej. nombre del cliente), filtros opcionales, forma de pago, teléfono del cliente (opcional).
- **Lugares precargados** (supermercados, hospitales, colegios, municipalidad, etc.) elegibles por nombre.
- **Sugerencia por teléfono**: si el operador tipea el teléfono, se sugieren direcciones de pedidos anteriores de ese número (reemplaza la ayuda que hoy da la línea IP).
- **Canal de origen** registrado: presencial, WhatsApp, teléfono, otro.
- **Pedido programado**: con fecha y hora; el sistema lo despacha automáticamente **N minutos antes** (por defecto 15, configurable), con la misma lógica que un viaje común, y le llega al chofer marcado como programado con la hora de búsqueda. Reemplaza el aviso por audio que hoy hace el operador.

### 5.2 Móvil = chofer + auto
- Un **móvil** es el par chofer + auto durante una sesión. Hay autos de un solo chofer y autos compartidos entre varios choferes.
- Al iniciar sesión, el chofer elige el auto entre los que tiene habilitados (si tiene uno solo, se elige automáticamente). Un auto no puede estar en dos sesiones a la vez.
- *Decisión del diseñador:* las sanciones se aplican al **chofer** (son por conducta), no al auto.

### 5.3 Filtros
Recibe transferencia, espacio en baúl, auto VIP, chofer mujer, con AC, recibe débito, sin GNC, carga silla de ruedas, emite tickets. Cada filtro es atributo del chofer (ej. chofer mujer) o del auto (ej. baúl, AC, GNC, silla de ruedas); el móvil cumple la unión de ambos. Un pedido con filtros sólo se asigna a un móvil que cumple todos.

### 5.4 Forma de pago (sólo registro)
Efectivo, transferencia, débito, QR, cuenta empresa, ART. Viajes "a la zona" se marcan como cobrados por adelantado. Sin facturación ni caja en esta fase.

### 5.5 Despacho automático
1. Candidatos: choferes **LIBRES, con señal, no sancionados**, que cumplen los filtros.
2. **Fila de la central (FIFO)** — sólo para pedidos con canal **presencial** (el cliente pide en la central):
   - La parada es una zona en el mapa frente/muy próxima a la central. Un móvil **LIBRE dentro de la zona entra a la fila automáticamente**, sin avisar, ordenado por hora de llegada.
   - **Pierde su lugar si sale de la zona.**
   - Si un móvil de la fila está **sin señal**, conserva su lugar, pero antes de asignarle un pedido presencial la consola le pregunta al operador "¿El móvil X sigue en la central?" (el operador lo confirma con el chofer); si responde que no, sale de la fila y se pasa al siguiente. *(Interpretación del diseñador de "se le pregunta antes de asignarle".)*
   - Si la fila está vacía, el pedido presencial sigue la regla normal (paso 3).
3. Si no: el candidato con **menor tiempo de llegada por calles** (OSRM), no por distancia en línea recta.
4. El chofer recibe la oferta y tiene **~60 s** (configurable) para aceptar o rechazar.
5. **Rechazo o sin respuesta → el pedido pasa a la lista de despacho manual.** No se reofrece automáticamente a otro chofer.
6. Sin candidatos → pasa a despacho manual.

### 5.6 Despacho manual
- Lista de pedidos sin chofer, siempre visible, con **alarma visual y sonora** y tiempo de espera, hasta que se asignen o se cancelen con motivo.
- El operador elige el chofer a mano (con ayuda: candidatos ordenados por tiempo de llegada).
- La asignación manual también llega al chofer como **oferta con ~60 s**: puede aceptar o rechazar. Si rechaza o no responde, el pedido vuelve a la lista manual. *Decisión del diseñador:* ese rechazo **cuenta** para la sanción automática igual que uno automático.
- **Un pedido nunca desaparece**: todo pedido tiene un estado persistido y un historial de cambios (creado, ofrecido, rechazado, asignado, en curso, finalizado, cancelado), visible para el operador.

### 5.7 Sanciones
- **Automática**: por rechazos repetidos (por defecto: 3 rechazos/no respuestas en 1 h → 15 min sin recibir viajes; configurable).
- **Manual**: el operador puede sancionar a cualquier chofer en cualquier momento, con **motivo obligatorio** y duración.
- El operador ve quién está sancionado y puede levantar sanciones. Todo queda registrado (quién, cuándo, por qué).

### 5.8 Mapa de choferes (consola)
Estados con colores equivalentes a los actuales: disponible, sin señal, ocupado, desconectado; además sancionado. Pedidos activos también en el mapa.

### 5.9 Mensajería operador ↔ chofer
- Texto y audio, a un móvil o **difusión a todos los conectados**; el chofer también envía audio al operador.
- Los audios se guardan en el servidor y se reproducen en el navegador o la app; un audio que falla se puede reintentar; nunca se requiere reiniciar nada.

### 5.10 App de choferes
- Login **seguro** (no "últimos 3 dígitos del DNI"): usuario + contraseña real o PIN definido por el chofer, sesión persistente en el dispositivo.
- Botón LIBRE/OCUPADO; mapa con su posición y el viaje en curso.
- Pantalla de oferta con cuenta regresiva: dirección, observación, programado/hora, forma de pago; aceptar/rechazar.
- Flujo del viaje: aceptado → en camino → con pasajero → finalizado.
- GPS en segundo plano; funciona con WiFi o datos; reconexión automática; indicador claro de conexión.
- Audios (grabar/enviar/escuchar) y mensajes recibidos.

### 5.11 Cierre de turno
Al cerrar turno, la consola genera un resumen: viajes realizados (automático / manual), cancelados o sin chofer, programados pendientes para el próximo turno; el operador agrega objetos perdidos, reclamos y observaciones, y confirma. El operador entrante **ve el último cierre al abrir la consola**.

### 5.12 Simulador
- Choferes virtuales que circulan por la ciudad real (rutas OSRM), con conexión/desconexión, pérdida de señal, aceptación/rechazo/no respuesta con probabilidades configurables.
- Generador de pedidos con perfil de noche normal o cargada (supuesto inicial: ~25 móviles, 2 operadores, ~80 viajes por noche con picos; ajustable).
- Usa las mismas interfaces que la app real (no atajos internos), para que lo probado sea lo que corre.
- Sirve también para **capacitar operadores** antes del primer turno real.

### 5.13 Usuarios y administración mínima
- Roles: operador, administrador (alta/baja de choferes y vehículos con sus atributos de filtro, lugares precargados, parámetros configurables), chofer.

## 6. Arquitectura (decidida)

- **Servidor**: Node.js + TypeScript, Postgres (+ PostGIS si hace falta para geometría), WebSocket para tiempo real, almacenamiento de audios en disco/objeto.
- **Consola**: React + TypeScript en navegador, mapa MapLibre/Leaflet sobre OpenStreetMap.
- **App choferes**: React Native (Expo) + TypeScript.
- **Rutas**: OSRM autoalojado con el extracto OSM de **San Francisco, Córdoba, Argentina (CP 2400)** y alrededores. El mapa se corrige en OpenStreetMap (público) y el extracto + OSRM se regeneran automáticamente cada semana; no hay editor de mapa propio. *(Decisión del diseñador.)*
- **Direcciones → coordenadas** *(decisión del diseñador)*: primero lugares precargados e historial de direcciones; luego geocodificador sobre OSM (Nominatim autoalojado o interpolación por altura); si no se encuentra, **el operador marca el punto en el mapa con un clic**. Un pedido nunca queda bloqueado por una dirección no encontrada.
- **Corte de internet en la central** *(decisión del diseñador)*: la consola no funciona offline. Muestra un aviso visible de "Sin conexión", conserva lo que el operador estaba cargando y lo envía al volver. Para cortes largos, celular como módem de respaldo.
- **Despliegue**: un VPS; todo en contenedores para levantar igual en desarrollo y producción.
- La **lógica de despacho, sanciones y programados** es código puro, separado de red y base de datos, con tests unitarios.

## 7. Lo que queda al builder

- Framework web concreto del servidor, ORM/consultas, librería de mapas, estructura del monorepo.
- Esquema de base de datos y protocolo de mensajes WebSocket.
- Formato de audio y estrategia de almacenamiento.
- Cómo se distribuye/instala la app de choferes en esta fase de simulación.
- Proveedor de VPS y estrategia de backups.
- Parámetros por defecto no fijados arriba.

## 8. Alcance y fin de la Fase 1

La Fase 1 termina en un sistema **validado en simulación**. Preparar la salida a turnos reales (GPS en segundo plano robusto en Android económicos, notificaciones push para despertar la app ante una oferta, monitoreo y alertas, backups, plan de vuelta al sistema viejo, capacitación) es una etapa posterior que se planifica aparte.

## 9. Supuestos a confirmar con datos reales

- Cantidad de móviles, operadores y viajes por turno (supuesto: 25 / 2 / 80 por noche).
- Límites de la zona de cobertura y qué cuenta como viaje "a la zona".
- Lista real de lugares precargados.
- Ubicación exacta de la central y tamaño de la zona de la parada.
- Completitud de alturas de calles de San Francisco en OpenStreetMap (determina cuánto se usa el clic en el mapa).
