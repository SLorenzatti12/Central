import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import { hasSignal, isSanctioned, parseDriverMsg, type DriverMsg, type Filter, type Movil, type MovilView, type Order, type Sanction, type ToDriver, type ToOperator, type TripInfo } from '@central/core';
import { sessionFromToken } from './auth.js';
import type { Fleet } from './fleet.js';
import { openAlerts } from './repos/alerts.js';
import { insertFix } from './repos/fixes.js';
import { activeOrders, offeredTo, tripOf } from './repos/orders.js';
import { activeSanctions } from './repos/sanctions.js';

declare module 'fastify' {
  interface FastifyInstance { fleet: Fleet; hub: Hub }
}

export const offerMsg = (o: Order): Extract<ToDriver, { t: 'offer' }> => ({
  t: 'offer', orderId: o.id, address: o.address, pickup: o.pickup, observation: o.observation, payment: o.payment,
  scheduledAt: o.scheduledAt?.toISOString() ?? null, deadline: o.offerDeadline!.toISOString(),
});

export const tripInfo = ({ destination, dropoff, fare, prepaid }: Order): TripInfo => ({ destination, dropoff, fare, prepaid });
export const tripMsg = (o: Order): ToDriver => ({ t: 'trip_state', orderId: o.id, status: o.status, ...tripInfo(o) });

type DriverHandler = (driverId: string, m: DriverMsg) => Promise<void>;

export class Hub {
  private drivers = new Map<string, WebSocket>();
  private operators = new Set<WebSocket>();
  private offers = new Map<string, Extract<ToDriver, { t: 'offer' }>>();
  private sanctions: Sanction[] = [];
  private handler: DriverHandler | null = null;
  // Cola por chofer: el mensaje N+1 no se procesa hasta que termine el N (sobrevive a reconexiones).
  private chains = new Map<string, Promise<void>>();
  /** Chofer → última oferta que su teléfono confirmó haber recibido. */
  readonly delivered = new Map<string, string>();

  constructor(private app: FastifyInstance, private fleet: Fleet) {}

  private now = (): Date => this.app.deps.now?.() ?? new Date();
  onDriverMsg(h: DriverHandler): void { this.handler = h; }

  view(m: Movil): MovilView {
    const now = this.now();
    return { ...m, signal: hasSignal(m, now, this.app.getConfig()), sanctioned: isSanctioned(m.driverId, this.sanctions, now), label: this.fleet.label(m.driverId), plate: this.fleet.plate(m.driverId) };
  }

  private send(ws: WebSocket | undefined, msg: ToDriver | ToOperator): void {
    if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  }

  toDriver(driverId: string, msg: ToDriver): void {
    if (msg.t === 'offer') { this.offers.set(driverId, msg); this.delivered.delete(driverId); }
    else if (msg.t === 'offer_closed' && this.offers.get(driverId)?.orderId === msg.orderId) this.offers.delete(driverId);
    const ws = this.drivers.get(driverId);
    this.send(ws, msg);
    if (msg.t === 'offer') this.confirmDelivery(ws, msg.orderId);
  }
  /** El teléfono contesta el ping solo, sin que la app haga nada. */
  private confirmDelivery(ws: WebSocket | undefined, orderId: string): void {
    if (ws && ws.readyState === ws.OPEN) ws.ping(orderId);
  }
  ping(): void { this.toAllDrivers({ t: 'ping' }); this.toOperators({ t: 'ping' }); }
  toAllDrivers(msg: ToDriver): void { for (const id of this.drivers.keys()) this.toDriver(id, msg); }
  toOperators(msg: ToOperator): void { for (const ws of this.operators) this.send(ws, msg); }

  /** Logout del chofer: sale de la flota y de la fila, y se cierra su socket. */
  removeDriver(driverId: string): void {
    this.fleet.remove(driverId); this.offers.delete(driverId); this.chains.delete(driverId);
    const ws = this.drivers.get(driverId); this.drivers.delete(driverId);
    ws?.close(4001, 'logout');
    this.toOperators({ t: 'movil_gone', driverId });
    this.toOperators({ t: 'queue', queue: this.fleet.queue() });
  }

  /** Recarga la caché de sanciones vigentes (MovilView.sanctioned) desde la DB. */
  async refreshSanctions(): Promise<Sanction[]> {
    this.sanctions = await activeSanctions(this.app.deps.sql, this.now());
    return this.sanctions;
  }

  pushMovil(driverId: string, queueChanged = false): void {
    const m = this.fleet.get(driverId);
    if (m) this.toOperators({ t: 'movil', movil: this.view(m) });
    if (queueChanged) this.toOperators({ t: 'queue', queue: this.fleet.queue() });
  }

  private async snapshot(ws: WebSocket): Promise<void> {
    const now = this.now();
    await this.refreshSanctions();
    const orders = await activeOrders(this.app.deps.sql, now);
    this.send(ws, { t: 'snapshot', moviles: this.fleet.list().map(m => this.view(m)), orders, queue: this.fleet.queue(), sanctions: this.sanctions, alerts: await openAlerts(this.app.deps.sql) });
  }

  private async handleDriver(driverId: string, vehicleId: string, raw: string): Promise<void> {
    const m = parseDriverMsg(raw);
    if (!m) { this.app.log.warn({ driverId }, 'mensaje de chofer inválido ignorado'); return; }
    const now = this.now();
    if (m.t === 'fix') {
      this.pushMovil(driverId, this.fleet.fix(driverId, { lat: m.lat, lon: m.lon }, now));
      // Respaldo de recorridos: un fallo de DB no debe cortar el flujo del chofer.
      void insertFix(this.app.deps.sql, { driverId, vehicleId, at: now, lat: m.lat, lon: m.lon })
        .catch(e => this.app.log.error(e, 'no se pudo guardar el fix'));
    }
    else if (m.t === 'state') {
      // Con un viaje asignado está ocupado: el teléfono pudo cortarse antes de enterarse.
      const trip = m.state === 'free' ? await tripOf(this.app.deps.sql, driverId) : null;
      this.pushMovil(driverId, this.fleet.setState(driverId, trip ? 'busy' : m.state, now));
      if (trip) this.toDriver(driverId, tripMsg(trip));
    }
    else if (m.t === 'away') { this.fleet.setAway(driverId); this.pushMovil(driverId); }
    if (this.handler) await this.handler(driverId, m);
  }

  async routes(app: FastifyInstance): Promise<void> {
    app.get<{ Querystring: { token?: string } }>('/ws', { websocket: true }, (socket, req) => {
      // Los listeners se enganchan ya; los mensajes esperan a que termine la autenticación (orden preservado).
      const ready = this.accept(socket, req.query.token).catch(e => { app.log.error(e); socket.close(1011); return null; });
      socket.on('message', raw => void ready.then(ctx => ctx?.onMessage(String(raw))));
      socket.on('close', () => void ready.then(ctx => ctx?.onClose()));
    });
  }

  private async accept(socket: WebSocket, token: string | undefined): Promise<{ onMessage(s: string): Promise<void>; onClose(): void } | null> {
    const sql = this.app.deps.sql;
    const auth = token ? await sessionFromToken(sql, token) : null;
    if (!auth) { socket.close(4401, 'unauthorized'); return null; }

    if (auth.kind !== 'driver') {
      this.operators.add(socket);
      try { await this.snapshot(socket); } catch (e) { this.operators.delete(socket); throw e; }
      return { onMessage: async () => {}, onClose: () => { this.operators.delete(socket); } };
    }

    const id = auth.subjectId;
    const [d] = await sql`select name, attrs from drivers where id = ${id}`;
    const [v] = await sql`select label, plate, attrs from vehicles where id = ${auth.vehicleId}`;
    if (!d || !v) { socket.close(4401, 'unauthorized'); return null; }
    // Tras un reinicio la flota está vacía pero la oferta vigente sigue en DB: se reanuda.
    const resumed = this.fleet.get(id)?.pendingOfferOrderId ? null : await offeredTo(sql, id, this.now());
    const trip = this.fleet.get(id) ? null : await tripOf(sql, id);
    const alert = (await openAlerts(sql)).some(a => a.driverId === id);
    const old = this.drivers.get(id);
    this.drivers.set(id, socket);
    if (old && old !== socket) old.close(4000, 'replaced');
    const movil = this.fleet.connect(id, auth.vehicleId!, { driver: d.attrs as Filter[], vehicle: v.attrs as Filter[] }, `${v.label} · ${d.name}`, v.plate);
    if (resumed) { this.fleet.setPendingOffer(id, resumed.id); this.offers.set(id, offerMsg(resumed)); }
    const queued = this.fleet.queue().some(e => e.driverId === id); // recién ahora se lo puede mostrar en la fila recuperada
    this.fleet.setAlert(id, alert);
    if (alert) this.send(socket, { t: 'alert', active: true });
    if (trip) { this.fleet.setState(id, 'busy', this.now()); this.send(socket, tripMsg(trip)); }
    this.pushMovil(id, queued);
    const pending = this.fleet.get(id)?.pendingOfferOrderId ?? movil.pendingOfferOrderId;
    const offer = this.offers.get(id);
    if (pending && offer?.orderId === pending) {
      this.send(socket, offer);
      if (!resumed) this.confirmDelivery(socket, pending); // tras un reinicio no cuenta: pudo perder tiempo por la falla
    }
    socket.on('pong', d => this.delivered.set(id, String(d)));
    return {
      onMessage: s => {
        const p = (this.chains.get(id) ?? Promise.resolve())
          .then(() => this.handleDriver(id, auth.vehicleId!, s)).catch(e => {
            // Quedaría esperando una respuesta que no va a llegar: que reconecte y vea el estado real.
            this.app.log.error(e); this.delivered.delete(id); socket.close(1011);
          });
        this.chains.set(id, p);
        return p;
      },
      onClose: () => {
        if (this.drivers.get(id) !== socket) return; // reemplazado o logout: no tocar al socket nuevo
        this.drivers.delete(id); this.fleet.disconnect(id); this.pushMovil(id);
      },
    };
  }
}
