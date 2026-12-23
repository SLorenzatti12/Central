import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { exclusion, fareFor } from '@central/core';
import type { Channel, Filter, LatLon, Order, Payment } from '@central/core';
import { requireAuth } from '../auth.js';
import { Conflict } from '../dispatcher.js';
import { geocode, inCity } from '../geocode.js';
import { operatorUsername } from '../repos/people.js';
import { fixesBetween } from '../repos/fixes.js';
import { activeSanctions } from '../repos/sanctions.js';
import { StaleOrder, activeOrders, getOrder, insertOrder, orderEvents, recentAddressesByPhone } from '../repos/orders.js';

const FILTERS = ['transfer', 'trunk', 'vip', 'female_driver', 'ac', 'debit', 'no_gnc', 'wheelchair', 'tickets'];
const PAYMENTS = ['cash', 'transfer', 'debit', 'qr', 'company', 'art'];
const CHANNELS = ['in_person', 'whatsapp', 'phone', 'other'];
const txt = (max: number) => ({ type: 'string', maxLength: max });
const idParams = { type: 'object', properties: { id: { type: 'string' } } };

const point = { type: 'object', additionalProperties: false, required: ['lat', 'lon'], properties: { lat: { type: 'number' }, lon: { type: 'number' } } };

const orderBody = {
  type: 'object', additionalProperties: false, required: ['address', 'pickup', 'filters', 'payment', 'prepaid', 'channel'],
  properties: {
    id: { type: 'string', format: 'uuid' }, address: { ...txt(300), minLength: 1 },
    pickup: point, destination: txt(300), dropoff: point,
    observation: txt(500), filters: { type: 'array', uniqueItems: true, items: { enum: FILTERS } },
    payment: { enum: PAYMENTS }, prepaid: { type: 'boolean' }, channel: { enum: CHANNELS },
    phone: txt(40), priority: { type: 'boolean' }, scheduledAt: { type: 'string', format: 'date-time' },
  },
};

export async function orderRoutes(app: FastifyInstance): Promise<void> {
  const { sql } = app.deps;
  const now = () => app.deps.now?.() ?? new Date();
  const op = { onRequest: requireAuth('operator') };

  /** Mapea errores de dominio a HTTP; el resto sube como 500. */
  const guard = async (reply: import('fastify').FastifyReply, fn: () => Promise<unknown>) => {
    try { return await fn(); } catch (e) {
      if (e instanceof StaleOrder) return reply.code(409).send({ error: 'stale' });
      if (e instanceof Conflict) return reply.code(409).send({ error: e.reason });
      throw e;
    }
  };
  /** Importe estimado del viaje. Sin distancia por calle confiable no hay importe; nunca frena un pedido. */
  const quote = async (pickup: LatLon, dropoff: LatLon): Promise<{ fare: number | null; distanceM: number | null }> => {
    const none = { fare: null, distanceM: null };
    if (!inCity(pickup) || !inCity(dropoff)) return none; // fuera del mapa OSRM ajusta a la calle más cercana y la distancia sería falsa
    try {
      const r = await app.deps.eta.etas([{ id: 'trip', pos: pickup }], dropoff);
      const distanceM = r.degraded ? undefined : r.distM?.get('trip');
      return distanceM === undefined ? none : { fare: fareFor(distanceM, app.getConfig()), distanceM };
    } catch (e) { app.log.error(e, 'fare failed'); return none; }
  };
  const exists = async (id: string) => (await getOrder(sql, id)) !== null;

  app.post<{ Body: { pickup: LatLon; dropoff: LatLon } }>(
    '/fare', { ...op, schema: { body: { type: 'object', additionalProperties: false, required: ['pickup', 'dropoff'], properties: { pickup: point, dropoff: point } } } },
    async req => quote(req.body.pickup, req.body.dropoff));

  app.post<{ Body: { id?: string; address: string; pickup: LatLon; destination?: string; dropoff?: LatLon; observation?: string; filters: Filter[]; payment: Payment; prepaid: boolean; channel: Channel; phone?: string; priority?: boolean; scheduledAt?: string } }>(
    '/orders', { ...op, schema: { body: orderBody } }, async (req, reply) => {
      const b = req.body; const t = now();
      // Alta idempotente: si la respuesta se perdió y la consola reintenta, no se duplica ni se vuelve a despachar.
      const dup = b.id ? await getOrder(sql, b.id) : null;
      if (dup) return reply.code(200).send(dup);
      if (!inCity(b.pickup)) return reply.code(400).send({ error: 'outside_city' });
      const address = b.address.trim();
      if (!address) return reply.code(400).send({ error: 'address_required' });
      const sched = b.scheduledAt ? new Date(b.scheduledAt) : null;
      if (sched && Number.isNaN(sched.getTime())) return reply.code(400).send({ error: 'invalid_scheduledAt' });
      const future = sched !== null && sched.getTime() > t.getTime();
      const order: Order = {
        id: b.id ?? randomUUID(), status: future ? 'scheduled' : 'pending', address, pickup: b.pickup,
        observation: b.observation?.trim() || null, filters: b.filters, payment: b.payment, prepaid: b.prepaid,
        channel: b.channel, phone: b.phone?.replace(/\D/g, '') || null, scheduledAt: future ? sched : null,
        driverId: null, offerDeadline: null, everManual: false, distanceM: null, startedAt: null, createdByName: await operatorUsername(sql, req.auth!.subjectId), priority: b.priority ?? false,
        destination: b.destination?.trim() || null, dropoff: b.dropoff ?? null, fare: b.dropoff ? (await quote(b.pickup, b.dropoff)).fare : null, finalFare: null, meterFare: null, createdAt: t, finishedAt: null, cancelReason: null, cancelledAt: null,
      };
      try {
        await insertOrder(sql, order, req.auth!.subjectId);
      } catch (e) {
        // carrera entre dos altas con el mismo id: gana la primera, la otra devuelve ese pedido
        const dup = (e as { code?: string }).code === '23505' && b.id ? await getOrder(sql, b.id) : null;
        if (dup) return reply.code(200).send(dup);
        throw e;
      }
      app.hub.toOperators({ t: 'order', order });
      // Se despacha antes de responder (ya persistido); un fallo del despacho no invalida el pedido: el tick lo recupera.
      if (!future) await app.dispatcher.dispatch(order.id).catch(e => app.log.error(e, 'dispatch failed'));
      return reply.code(201).send((await getOrder(sql, order.id)) ?? order);
    });

  app.post<{ Params: { id: string }; Body: { reason: string } }>(
    '/orders/:id/cancel', { ...op, schema: { params: idParams, body: { type: 'object', additionalProperties: false, required: ['reason'], properties: { reason: txt(300) } } } },
    async (req, reply) => {
      const reason = req.body.reason.trim();
      if (!reason) return reply.code(400).send({ error: 'reason_required' });
      if (!await exists(req.params.id)) return reply.code(404).send({ error: 'not_found' });
      return guard(reply, async () => { await app.dispatcher.cancel(req.params.id, reason, req.auth!.subjectId); return { ok: true }; });
    });

  app.post<{ Params: { id: string }; Body: { driverId: string } }>(
    '/orders/:id/assign', { ...op, schema: { params: idParams, body: { type: 'object', additionalProperties: false, required: ['driverId'], properties: { driverId: { type: 'string', minLength: 1 } } } } },
    async (req, reply) => {
      if (!await exists(req.params.id)) return reply.code(404).send({ error: 'not_found' });
      return guard(reply, async () => { await app.dispatcher.manualAssign(req.params.id, req.body.driverId, req.auth!.subjectId); return { ok: true }; });
    });

  app.post<{ Params: { id: string }; Body: { driverId: string; present: boolean } }>(
    '/orders/:id/queue-confirm', { ...op, schema: { params: idParams, body: { type: 'object', additionalProperties: false, required: ['driverId', 'present'], properties: { driverId: { type: 'string', minLength: 1 }, present: { type: 'boolean' } } } } },
    async (req, reply) => {
      if (!await exists(req.params.id)) return reply.code(404).send({ error: 'not_found' });
      return guard(reply, async () => { await app.dispatcher.confirmQueue(req.params.id, req.body.driverId, req.body.present); return { ok: true }; });
    });

  app.get<{ Params: { id: string } }>('/orders/:id/events', { ...op, schema: { params: idParams } }, async (req, reply) =>
    await exists(req.params.id) ? orderEvents(sql, req.params.id) : reply.code(404).send({ error: 'not_found' }));

  app.get<{ Params: { id: string } }>('/orders/:id/track', { ...op, schema: { params: idParams } }, async (req, reply) => {
    if (!await exists(req.params.id)) return reply.code(404).send({ error: 'not_found' });
    const evs = await orderEvents(sql, req.params.id);
    const acc = evs.filter(e => e.event.type === 'accept').at(-1);
    if (!acc || acc.event.type !== 'accept') return { driverId: null, points: [] };
    const end = evs.find(e => e.at >= acc.at && (e.event.type === 'finish' || e.event.type === 'cancel'));
    return { driverId: acc.event.driverId, points: await fixesBetween(sql, acc.event.driverId, acc.at, end?.at ?? now()) };
  });

  app.get<{ Params: { id: string } }>('/orders/:id/candidates', { ...op, schema: { params: idParams } }, async (req, reply) => {
    const order = await getOrder(sql, req.params.id);
    if (!order) return reply.code(404).send({ error: 'not_found' });
    const sanctions = await activeSanctions(sql, now());
    const excluded: Record<string, number> = {};
    const elig = app.fleet.list().filter(m => {
      const why = exclusion(order, m, sanctions, now(), app.getConfig());
      if (why) excluded[why] = (excluded[why] ?? 0) + 1;
      return why === null;
    });
    const from = elig.flatMap(m => (m.lastFix ? [{ id: m.driverId, pos: m.lastFix.pos }] : []));
    const { etaSec, degraded } = from.length ? await app.deps.eta.etas(from, order.pickup) : { etaSec: new Map<string, number>(), degraded: false };
    const candidates = elig.map(m => ({ driverId: m.driverId, label: app.fleet.label(m.driverId), etaSec: etaSec.get(m.driverId) ?? null }))
      .sort((a, b) => (a.etaSec ?? Infinity) - (b.etaSec ?? Infinity));
    return { candidates, degraded, excluded };
  });

  app.get('/orders/active', op, async () => activeOrders(sql, now()));

  app.get<{ Params: { phone: string } }>('/suggest/phone/:phone', { ...op, schema: { params: { type: 'object', properties: { phone: { type: 'string', maxLength: 40 } } } } },
    async req => recentAddressesByPhone(sql, req.params.phone.replace(/\D/g, '')));

  app.get<{ Querystring: { q?: string } }>('/geocode', { ...op, schema: { querystring: { type: 'object', properties: { q: { type: 'string', maxLength: 200 } } } } },
    async req => geocode(req.query.q ?? '', { sql, fetchImpl: app.deps.fetchImpl }));
}
