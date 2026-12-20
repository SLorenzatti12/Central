import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Channel, Filter, LatLon, Order, Payment } from '@central/core';
import { requireAuth } from '../auth.js';
import { Conflict } from '../dispatcher.js';
import { geocode, inCity } from '../geocode.js';
import { StaleOrder, activeOrders, getOrder, insertOrder, recentAddressesByPhone } from '../repos/orders.js';

const FILTERS = ['transfer', 'trunk', 'vip', 'female_driver', 'ac', 'debit', 'no_gnc', 'wheelchair', 'tickets'];
const PAYMENTS = ['cash', 'transfer', 'debit', 'qr', 'company', 'art'];
const CHANNELS = ['in_person', 'whatsapp', 'phone', 'other'];
const txt = (max: number) => ({ type: 'string', maxLength: max });
const idParams = { type: 'object', properties: { id: { type: 'string' } } };

const orderBody = {
  type: 'object', additionalProperties: false, required: ['address', 'pickup', 'filters', 'payment', 'prepaid', 'channel'],
  properties: {
    address: { ...txt(300), minLength: 1 },
    pickup: { type: 'object', additionalProperties: false, required: ['lat', 'lon'], properties: { lat: { type: 'number' }, lon: { type: 'number' } } },
    observation: txt(500), filters: { type: 'array', uniqueItems: true, items: { enum: FILTERS } },
    payment: { enum: PAYMENTS }, prepaid: { type: 'boolean' }, channel: { enum: CHANNELS },
    phone: txt(40), scheduledAt: { type: 'string', format: 'date-time' },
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
  const exists = async (id: string) => (await getOrder(sql, id)) !== null;

  app.post<{ Body: { address: string; pickup: LatLon; observation?: string; filters: Filter[]; payment: Payment; prepaid: boolean; channel: Channel; phone?: string; scheduledAt?: string } }>(
    '/orders', { ...op, schema: { body: orderBody } }, async (req, reply) => {
      const b = req.body; const t = now();
      if (!inCity(b.pickup)) return reply.code(400).send({ error: 'outside_city' });
      const address = b.address.trim();
      if (!address) return reply.code(400).send({ error: 'address_required' });
      const sched = b.scheduledAt ? new Date(b.scheduledAt) : null;
      if (sched && Number.isNaN(sched.getTime())) return reply.code(400).send({ error: 'invalid_scheduledAt' });
      const future = sched !== null && sched.getTime() > t.getTime();
      const order: Order = {
        id: randomUUID(), status: future ? 'scheduled' : 'pending', address, pickup: b.pickup,
        observation: b.observation?.trim() || null, filters: b.filters, payment: b.payment, prepaid: b.prepaid,
        channel: b.channel, phone: b.phone?.replace(/\D/g, '') || null, scheduledAt: future ? sched : null,
        driverId: null, offerDeadline: null, everManual: false, createdAt: t, finishedAt: null, cancelReason: null, cancelledAt: null,
      };
      await insertOrder(sql, order, req.auth!.subjectId);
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

  app.get('/orders/active', op, async () => activeOrders(sql, now()));

  app.get<{ Params: { phone: string } }>('/suggest/phone/:phone', { ...op, schema: { params: { type: 'object', properties: { phone: { type: 'string', maxLength: 40 } } } } },
    async req => recentAddressesByPhone(sql, req.params.phone.replace(/\D/g, '')));

  app.get<{ Querystring: { q?: string } }>('/geocode', { ...op, schema: { querystring: { type: 'object', properties: { q: { type: 'string', maxLength: 200 } } } } },
    async req => geocode(req.query.q ?? '', { sql, fetchImpl: app.deps.fetchImpl }));
}
