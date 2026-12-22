# Central
Sistema de asignación de viajes

Sistema de despacho para una remisería de San Francisco (Córdoba, Argentina): recibe pedidos, ofrece el viaje al móvil con menor tiempo de llegada por calles (OSRM), maneja la fila de la central, despacho manual, sanciones, programados, mensajería y cierre de turno.

**Estado: la Fase 1 es sólo simulación.** Hoy existen el servidor de despacho, un simulador headless (choferes y pedidos virtuales) y la consola del operador; la app de choferes (Plan 3) ya existe.

- Diseño: [docs/superpowers/specs/2026-12-20-remiseria-fase1-design.md](docs/superpowers/specs/2026-12-20-remiseria-fase1-design.md)
- Plan 1 (núcleo: servidor + simulador): [docs/superpowers/plans/2026-12-20-fase1-plan1-nucleo-servidor.md](docs/superpowers/plans/2026-12-20-fase1-plan1-nucleo-servidor.md)
- Plan 2 (consola del operador): [docs/superpowers/plans/2026-12-21-fase1-plan2-consola.md](docs/superpowers/plans/2026-12-21-fase1-plan2-consola.md)

## Estructura

| Paquete | Qué es |
|---|---|
| `packages/core` (`@central/core`) | Lógica de dominio pura y protocolo WebSocket |
| `apps/server` (`@central/server`) | Fastify (HTTP + WebSocket) + Postgres |
| `apps/simulator` (`@central/simulator`) | Choferes y pedidos virtuales contra la API real |
| `apps/console` (`@central/console`) | Consola web del operador (React + Vite) |

## Requisitos

- Node 24
- pnpm vía corepack: `corepack enable` (o anteponer `corepack` a cada comando: `corepack pnpm ...`)
- Docker Desktop (Postgres y OSRM corren en contenedores)

```sh
corepack pnpm install
cp .env.example .env
```

`pnpm-workspace.yaml` ya permite el build de esbuild (`allowBuilds`), no hace falta aprobarlo a mano.

## OSRM (una sola vez)

Descarga Argentina, recorta San Francisco y procesa el mapa en `data/osrm`:

```sh
infra/osrm/prepare.sh            # --refresh para volver a descargar
```

En macOS el puerto 5000 lo ocupa AirPlay Receiver: dejar en `.env` `OSRM_PORT=5001` y `OSRM_URL=http://localhost:5001`.

## Levantar la infraestructura

```sh
docker compose up -d             # db (5432), db_test (5433, para tests) y osrm
```

## Primer admin y servidor

El servidor lee `DATABASE_URL`, `OSRM_URL`, `AUDIO_DIR` y `PORT` (3000) del entorno. `dev` carga `.env` de la raíz solo (`--env-file-if-exists`); para `seed` hay que exportarlo antes:

```sh
set -a; source .env; set +a
corepack pnpm --filter @central/server seed   # crea el admin con ADMIN_USER / ADMIN_PASS (migra la base si hace falta)
corepack pnpm --filter @central/server dev    # servidor en http://localhost:3000 con recarga
```

Con el admin se dan de alta autos, choferes y la zona de la central (`/admin/vehicles`, `/admin/drivers`, `PUT /admin/config` con `centralZone`).

## Simulador

Con el servidor andando. Crea los choferes/autos que falten, los conecta por WebSocket y genera pedidos con proceso de Poisson:

```sh
SIM_ADMIN_USER=admin SIM_ADMIN_PASS=... \
  corepack pnpm --filter @central/simulator start -- --drivers 25 --profile busy --minutes 60 --start 22:00 --seed 42
```

| Flag | Default | Significado |
|---|---|---|
| `--drivers` | 25 | cantidad de choferes virtuales |
| `--profile` | `normal` | `normal` (10 pedidos/h) o `busy` (x2, con picos x4 de 03:00 a 05:00) |
| `--minutes` | 60 | duración de la corrida |
| `--start` | `22:00` | hora simulada de arranque (HH:MM) |
| `--seed` | 42 | semilla del azar (corridas repetibles) |

Variables: `SIM_ADMIN_USER` y `SIM_ADMIN_PASS` (obligatorias, un usuario admin), `SIM_BASE_URL` (default `http://localhost:3000`), `OSRM_URL` (default `http://localhost:5001`). Cada 30 s imprime pedidos por estado, móviles y largo de la fila. `Ctrl+C` lo detiene.

## Consola

Con el servidor andando (ver arriba), idealmente con el simulador corriendo para ver móviles y pedidos:

```sh
corepack pnpm --filter @central/console dev   # http://localhost:5173
```

Se entra con el admin creado por `seed` (`ADMIN_USER` / `ADMIN_PASS`). El operador puede:

- cargar pedidos
- ver el mapa en vivo de móviles y pedidos
- despacho manual: alarma y candidatos ordenados por ETA
- mandar mensajes de texto y audio
- sancionar móviles
- cerrar el turno

El rol admin tiene además la pestaña Administración (choferes, autos, lugares y parámetros).

Colores del mapa:

| Color | Significado |
|---|---|
| Amarillo | móvil libre |
| Amarillo con punto negro | libre, sin señal |
| Azul | ocupado |
| Blanco | desconectado |
| Borde rojo | sancionado |
| Verde (pedido) | pedido en despacho manual |

Sin conexión: aparece un banner y la consola reconecta sola; un pedido cargado mientras tanto queda en espera y se envía al volver, sin duplicarse.

El proxy `/api` es sólo de desarrollo (Vite); servirlo en producción es parte de la etapa de puesta en marcha.

## App de choferes

App Expo para los choferes (`apps/driver`, `@central/driver`). Se prueba en el iPhone con Expo Go, contra el servidor de la Mac.

1. Con el servidor andando, en la Mac:

   ```sh
   corepack pnpm --filter @central/driver start
   ```

2. Instalar Expo Go desde el App Store y escanear el QR de la terminal con la cámara del iPhone.
3. El iPhone y la Mac tienen que estar en la misma WiFi.
4. Si el teléfono no conecta, revisar que el firewall de macOS permita conexiones entrantes a Node en el puerto 3000.
5. La app toma la URL del servidor de `EXPO_PUBLIC_SERVER_URL` si está definida; si no, usa `http://<host de Expo>:3000`.

Para probar, crear un chofer desde la consola con un usuario admin: Administración → Choferes → completar Usuario, Nombre y Contraseña, marcar los Autos habilitados y tocar "Guardar chofer". Con dos autos habilitados, la app pide elegir cuál usar.

Limitación conocida: los audios grabados en la consola (webm/opus) pueden no reproducirse en iPhone; en Android sí.

## Tests

```sh
docker compose up -d db_test osrm
corepack pnpm -r --workspace-concurrency=1 test
```

- Se corre de a un paquete a la vez porque los tests del servidor y el e2e comparten `db_test` (`TEST_DATABASE_URL`, default `postgres://remiseria:remiseria@localhost:5433/remiseria_test`).
- `apps/simulator/src/e2e.test.ts` levanta el servidor real contra `db_test` y OSRM, y corre 10 choferes con un reloj acelerado x240 (2 h de noche `busy` en ~30 s). Verifica que ningún pedido se pierde. Si OSRM no responde, falla con un mensaje claro (usa `OSRM_URL`, default `http://localhost:5001`).
- Chequeo de tipos: `corepack pnpm -r typecheck`.
