import { TRACK_GAP_MS, decideDispatch, eligible, fareFor, isSanctioned, measureTrack, metersBetween, needsAutoSanction, type DispatchConfig, type Order, type Sanction } from '@central/core';
import type { Sql } from './db.js';
import type { EtaProvider } from './eta.js';
import type { Fleet } from './fleet.js';
import { offerMsg, tripMsg, type Hub } from './hub.js';
import { getConfig } from './repos/config.js';
import { raiseAlert } from './repos/alerts.js';
import { fixesBetween } from './repos/fixes.js';
import { StaleOrder, dueScheduled, expiredOffers, getOrder, orderEvents, stalePending, transitionOrder } from './repos/orders.js';
import { loadQueue } from './repos/queue.js';
import { activeSanctions, insertSanction, lastAutoSanctionFrom, recordRejection, rejectionsSince } from './repos/sanctions.js';

declare module 'fastify' {
  interface FastifyInstance { dispatcher: Dispatcher }
}

/** Asignación manual imposible; la ruta responde 409 con `reason`. */
export class Conflict extends Error {
  constructor(public reason: 'not_manual' | 'not_pending' | 'movil_unavailable' | 'sanctioned' | 'has_pending_offer') {
    super(`Conflicto: ${reason}`);
    this.name = 'Conflict';
  }
}

export interface DispatcherDeps { sql: Sql; fleet: Fleet; hub: Hub; eta: EtaProvider; now: () => Date }

const SYSTEM = 'system';
/** Espera de un pendiente antes de pasar a manual (incluye la respuesta de la operadora a queue_confirm). Aparte del plazo del chofer. */
const STALE_PENDING_MS = 60_000;
/** Al arrancar no se ofrece nada hasta que los choferes reconecten (reintentan cada 10 s como mucho). */
const RECONNECT_MS = 15_000;
/** Quien no volvió en este tiempo pierde su lugar en la fila recuperada. */
const QUEUE_KEEP_MS = 120_000;

export class Dispatcher {
  // Todo lo que crea ofertas pasa en serie: dos despachos simultáneos nunca eligen el mismo móvil.
  private lock: Promise<unknown> = Promise.resolve();
  private ticking: Promise<void> | null = null;
  private lastView = new Map<string, string>();
  private holdUntil = 0; // fin de la espera de arranque (ms); 0 = no hubo
  private held = false; // quedan pendientes por ofrecer al terminar la espera
  private keepQueueUntil = 0;

  constructor(private d: DispatcherDeps) {}

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.lock.then(fn);
    this.lock = p.catch(() => {});
    return p;
  }

  private warn(msg: string, e?: unknown): void { console.warn(`[dispatcher] ${msg}`, e instanceof Error ? e.message : e ?? ''); }

  /** Arranque del servidor: recupera la fila y espera a los choferes antes de ofrecer. */
  async resume(): Promise<void> {
    this.d.fleet.restoreQueue(await loadQueue(this.d.sql));
    const now = this.d.now().getTime();
    this.holdUntil = now + RECONNECT_MS; this.held = true; this.keepQueueUntil = now + QUEUE_KEEP_MS;
  }

  dispatch(orderId: string, skipQueue?: Set<string>): Promise<void> {
    return this.serial(() => this.doDispatch(orderId, skipQueue));
  }

  private async doDispatch(orderId: string, skipQueue?: Set<string>): Promise<void> {
    const { sql, fleet, hub } = this.d;
    const now = this.d.now();
    if (now.getTime() < this.holdUntil) return; // lo ofrece el tick al terminar la espera
    const order = await getOrder(sql, orderId);
    if (order?.status !== 'pending') { this.warn(`despacho ignorado: ${orderId} no está pendiente`); return; }
    const cfg = await getConfig(sql);
    const sanctions = await activeSanctions(sql, now);
    const moviles = fleet.list();
    const from = eligible(order, moviles, sanctions, now, cfg).flatMap(m => (m.lastFix ? [{ id: m.driverId, pos: m.lastFix.pos }] : []));
    const { etaSec, distM, degraded } = from.length ? await this.d.eta.etas(from, order.pickup) : { etaSec: new Map<string, number>(), distM: undefined, degraded: false };
    if (degraded) hub.toOperators({ t: 'warning', text: 'Servicio de rutas no disponible: tiempos estimados por distancia.' });
    // Lista fresca: durante la consulta de ETAs el estado de la flota pudo cambiar.
    const dec = decideDispatch({ order, moviles: fleet.list(), queue: fleet.queue(), sanctions, etaSec, now, cfg, skipQueue });
    if (dec.kind === 'offer') { await this.offer(order, dec.driverId, cfg, SYSTEM, degraded ? new Map() : distM ?? new Map()); return; }
    if (dec.kind === 'confirm_queue') {
      hub.toOperators({ t: 'queue_confirm', orderId, driverId: dec.driverId });
      hub.toOperators({ t: 'order', order });
      return;
    }
    await this.transition(orderId, { type: 'to_manual', reason: dec.reason }, SYSTEM);
  }

  /** Transición + aviso a operadores; StaleOrder → null (otro ya lo movió). */
  private async transition(orderId: string, ev: Parameters<typeof transitionOrder>[2], actor: string): Promise<Order | null> {
    try {
      const o = await transitionOrder(this.d.sql, orderId, ev, this.d.now(), actor);
      this.d.hub.toOperators({ t: 'order', order: o });
      return o;
    } catch (e) {
      if (!(e instanceof StaleOrder)) throw e;
      this.warn(`${ev.type} descartado para ${orderId}`, e);
      return null;
    }
  }

  /** distM: distancias ya calculadas por el despacho; sin mapa se consulta sólo este móvil. Nunca bloquea la oferta. */
  private async offer(order: Order, driverId: string, cfg: DispatchConfig, actor: string, distM?: Map<string, number>): Promise<boolean> {
    let distanceM = distM?.get(driverId) ?? null;
    const pos = this.d.fleet.get(driverId)?.lastFix?.pos;
    if (!distM && pos) {
      try {
        const r = await this.d.eta.etas([{ id: driverId, pos }], order.pickup);
        if (!r.degraded) distanceM = r.distM?.get(driverId) ?? null;
      } catch (e) { this.warn('distancia no disponible', e); }
    }
    const deadline = new Date(this.d.now().getTime() + cfg.offerTimeoutSec * 1000);
    const o = await this.transition(order.id, { type: 'offer', driverId, deadline, distanceM }, actor);
    if (!o) return false;
    this.d.fleet.setPendingOffer(driverId, o.id);
    this.d.hub.toDriver(driverId, offerMsg(o));
    this.d.hub.pushMovil(driverId);
    return true;
  }

  confirmQueue(orderId: string, driverId: string, present: boolean): Promise<void> {
    return this.serial(async () => {
      const { sql, fleet, hub } = this.d;
      const now = this.d.now();
      const order = await getOrder(sql, orderId);
      if (order?.status !== 'pending') throw new Conflict('not_pending');
      const cfg = await getConfig(sql);
      const ok = eligible(order, fleet.list(), await activeSanctions(sql, now), now, cfg, { ignoreSignal: true }).some(m => m.driverId === driverId);
      if (present && ok && await this.offer(order, driverId, cfg, SYSTEM)) return;
      // Ausente o ya no elegible: sale de la fila para no volver a ser cabeza.
      if ((!present || !ok) && fleet.dropFromQueue(driverId)) hub.toOperators({ t: 'queue', queue: fleet.queue() });
      await this.doDispatch(orderId, new Set([driverId]));
    });
  }

  manualAssign(orderId: string, driverId: string, actor: string): Promise<void> {
    return this.serial(async () => {
      const { sql, fleet } = this.d;
      const now = this.d.now();
      const order = await getOrder(sql, orderId);
      if (order?.status !== 'manual') throw new Conflict('not_manual');
      const m = fleet.get(driverId);
      if (!m || !m.connected || m.alert || m.state !== 'free') throw new Conflict('movil_unavailable');
      if (m.pendingOfferOrderId) throw new Conflict('has_pending_offer');
      if (isSanctioned(driverId, await activeSanctions(sql, now), now)) throw new Conflict('sanctioned');
      if (!await this.offer(order, driverId, await getConfig(sql), actor)) throw new Conflict('not_manual');
    });
  }

  /** Cierra la oferta del lado del chofer; limpia pendingOffer sólo si sigue apuntando a ese pedido. */
  private closeOffer(driverId: string, orderId: string, reason: 'accepted' | 'rejected' | 'timeout' | 'cancelled'): void {
    if (this.d.fleet.get(driverId)?.pendingOfferOrderId === orderId) this.d.fleet.setPendingOffer(driverId, null);
    this.d.hub.toDriver(driverId, { t: 'offer_closed', orderId, reason });
    this.d.hub.pushMovil(driverId);
  }

  async reply(driverId: string, orderId: string, accept: boolean): Promise<void> {
    const ev = accept ? { type: 'accept' as const, driverId } : { type: 'reject' as const, driverId, reason: 'rejected' as const };
    const o = await this.transition(orderId, ev, driverId);
    if (!o) {
      // Respuesta repetida de un pedido que ya es suyo (reintento tras reconexión): no es un vencimiento.
      const cur = await getOrder(this.d.sql, orderId);
      if (cur?.driverId === driverId && cur.status !== 'offered') return;
      this.closeOffer(driverId, orderId, 'timeout'); return;
    }
    if (!accept) { await this.rejected(driverId, orderId, 'rejected'); return; }
    this.closeOffer(driverId, orderId, 'accepted');
    // Asignado = ocupado: sale de la fila y no recibe otra oferta mientras va al pedido.
    const q = this.d.fleet.setState(driverId, 'busy', this.d.now());
    this.d.hub.pushMovil(driverId, q);
    this.d.hub.toDriver(driverId, tripMsg(o));
  }

  private async rejected(driverId: string, orderId: string, reason: 'rejected' | 'timeout'): Promise<void> {
    this.closeOffer(driverId, orderId, reason);
    if (reason === 'timeout' && this.d.hub.delivered.get(driverId) !== orderId) return; // no le llegó: no es un rechazo
    await recordRejection(this.d.sql, driverId, orderId, this.d.now());
    await this.maybeAutoSanction(driverId);
  }

  /** Alarma silenciosa: avisa ya, sin esperar turno, y después calla el teléfono si tenía una oferta sonando. */
  async alert(driverId: string, agoSec: number): Promise<void> {
    const { sql, fleet, hub } = this.d;
    const a = await raiseAlert(sql, {
      driverId, label: fleet.label(driverId), at: new Date(this.d.now().getTime() - agoSec * 1000), pos: fleet.get(driverId)?.lastFix?.pos ?? null,
    });
    fleet.setAlert(driverId, true);
    hub.toDriver(driverId, { t: 'alert', active: true });
    hub.toOperators({ t: 'alert', alert: a });
    hub.pushMovil(driverId);
    await this.serial(async () => {
      const orderId = fleet.get(driverId)?.pendingOfferOrderId;
      if (!orderId) return;
      await this.transition(orderId, { type: 'reject', driverId, reason: 'timeout' }, SYSTEM);
      this.closeOffer(driverId, orderId, 'timeout'); // sin recordRejection: no cuenta para sanción
    });
  }

  async trip(driverId: string, orderId: string, step: 'start_route' | 'pickup' | 'finish'): Promise<void> {
    const cur = await getOrder(this.d.sql, orderId);
    if (!cur || cur.driverId !== driverId) { this.warn(`trip ${step} de ${driverId} ignorado: ${orderId} no es suyo`); return; }
    const ev = step === 'finish' ? { type: step, finalFare: cur.status === 'on_board' ? await this.finalFare(cur, driverId) : null } : { type: step };
    const o = await this.transition(orderId, ev, driverId);
    if (!o) return;
    if (step !== 'pickup') this.d.hub.pushMovil(driverId, this.d.fleet.setState(driverId, step === 'finish' ? 'free' : 'busy', this.d.now()));
    this.d.hub.toDriver(driverId, tripMsg(o));
  }

  /** Importe por el recorrido con el pasajero a bordo; los cortes de GPS se miden por calle. Sin datos o con error, null: nunca impide finalizar. */
  private async finalFare(order: Order, driverId: string): Promise<number | null> {
    try {
      const from = (await orderEvents(this.d.sql, order.id)).filter(e => e.event.type === 'pickup').at(-1)?.at;
      if (!from) return null;
      const track = (await fixesBetween(this.d.sql, driverId, from, this.d.now())).map(f => ({ ...f, at: new Date(f.at) }));
      if (!track.length) return null;
      if (track[0]!.at.getTime() - from.getTime() > TRACK_GAP_MS) track.unshift({ ...order.pickup, at: from });
      const { meters, gaps } = measureTrack(track);
      const byStreet = await Promise.all(gaps.map(async ([a, b]) => (await this.d.eta.etas([{ id: 'gap', pos: a }], b)).distM?.get('gap') ?? metersBetween(a, b)));
      return fareFor(Math.round(byStreet.reduce((s, m) => s + m, meters)), await getConfig(this.d.sql));
    } catch (e) { this.warn(`importe final sin calcular para ${order.id}`, e); return null; }
  }

  /** Lanza StaleOrder si el pedido no se puede cancelar (la ruta responde 409). */
  cancel(orderId: string, reason: string, actor: string): Promise<void> {
    return this.serial(() => this.doCancel(orderId, reason, actor));
  }

  private async doCancel(orderId: string, reason: string, actor: string): Promise<void> {
    const o = await transitionOrder(this.d.sql, orderId, { type: 'cancel', reason }, this.d.now(), actor);
    this.d.hub.toOperators({ t: 'order', order: o });
    if (!o.driverId) return;
    if (this.d.fleet.get(o.driverId)?.pendingOfferOrderId === orderId) { this.closeOffer(o.driverId, orderId, 'cancelled'); return; }
    // Ya asignado: el viaje se cae y el móvil queda libre.
    this.d.hub.toDriver(o.driverId, tripMsg(o));
    this.d.hub.pushMovil(o.driverId, this.d.fleet.setState(o.driverId, 'free', this.d.now()));
  }

  maybeAutoSanction(driverId: string): Promise<void> {
    // En serie para que dos rechazos simultáneos no generen dos sanciones.
    return this.serial(async () => {
      const { sql } = this.d;
      const now = this.d.now();
      const cfg = await getConfig(sql);
      const times = await rejectionsSince(sql, driverId, new Date(now.getTime() - cfg.autoSanctionWindowMin * 60_000));
      if (!needsAutoSanction(times, await lastAutoSanctionFrom(sql, driverId), now, cfg)) return;
      const s = await insertSanction(sql, {
        driverId, from: now, until: new Date(now.getTime() + cfg.autoSanctionDurationMin * 60_000),
        kind: 'auto', reason: 'Rechazos reiterados', createdBy: null, liftedAt: null,
      });
      await this.announceSanction(s);
    });
  }

  /** Avisa una sanción creada o levantada: chofer, operadores y MovilView.sanctioned. */
  async announceSanction(s: Sanction): Promise<void> {
    await this.d.hub.refreshSanctions();
    this.d.hub.toDriver(s.driverId, { t: 'sanctioned', until: s.liftedAt ? null : s.until.toISOString() });
    this.d.hub.toOperators({ t: 'sanction', sanction: s });
    this.d.hub.pushMovil(s.driverId);
  }

  /** Un tick: vencimientos, programados, cambios de señal. Si el anterior sigue corriendo, devuelve ese. */
  runTickOnce(): Promise<void> {
    this.ticking ??= this.tick().finally(() => { this.ticking = null; });
    return this.ticking;
  }

  private async tick(): Promise<void> {
    const { sql, fleet, hub } = this.d;
    // Cada pedido aislado: un error se loguea y no frena al resto (ni a las otras fases).
    const each = async (load: () => Promise<Order[]>, fn: (o: Order) => Promise<void>) => {
      let orders: Order[];
      try { orders = await load(); } catch (e) { this.warn('tick: error de carga', e); return; }
      for (const o of orders) { try { await fn(o); } catch (e) { this.warn(`tick: error en ${o.id}`, e); } }
    };
    await each(() => expiredOffers(sql, this.d.now()), async o => {
      if (await this.transition(o.id, { type: 'reject', driverId: o.driverId!, reason: 'timeout' }, SYSTEM)) {
        await this.rejected(o.driverId!, o.id, 'timeout');
      }
    });
    await each(async () => dueScheduled(sql, this.d.now(), (await getConfig(sql)).scheduledLeadMin), async o => {
      if (await this.transition(o.id, { type: 'dispatch' }, SYSTEM)) await this.dispatch(o.id);
    });
    const t = this.d.now().getTime();
    if (this.held && t >= this.holdUntil) {
      this.held = false;
      await each(() => stalePending(sql, new Date(t + 1)), o => this.dispatch(o.id));
    }
    // Pendiente sin movimiento (despacho fallido, queue_confirm sin respuesta): a manual.
    if (t >= this.holdUntil + STALE_PENDING_MS) await each(() => stalePending(sql, new Date(t - STALE_PENDING_MS)), async o => {
      await this.transition(o.id, { type: 'to_manual', reason: 'no_candidates' }, SYSTEM);
    });
    if (this.keepQueueUntil && t >= this.keepQueueUntil) { this.keepQueueUntil = 0; fleet.dropMissing(); }
    for (const m of fleet.list()) {
      const v = hub.view(m); const key = `${v.signal}|${v.sanctioned}`;
      if (this.lastView.get(m.driverId) !== key) { this.lastView.set(m.driverId, key); hub.pushMovil(m.driverId); }
    }
  }
}
