import type { FastifyInstance } from 'fastify';
import type { Trip } from '@central/core';
import { requireAuth } from '../auth.js';
import { tripInfo } from '../hub.js';
import { setMeterFare, tripOf } from '../repos/orders.js';
import { activeSanctions } from '../repos/sanctions.js';

export async function driverRoutes(app: FastifyInstance): Promise<void> {
  const { sql } = app.deps;
  const now = () => app.deps.now?.() ?? new Date();

  // La app lo usa tras reiniciar para recuperar su móvil, su viaje y su sanción.
  app.get('/driver/me', { onRequest: requireAuth('driver') }, async req => {
    const { subjectId: id, vehicleId } = req.auth!;
    let label: string;
    if (app.fleet.get(id)) label = app.fleet.label(id);
    else { // fuera de la flota: misma etiqueta que arma hub.accept
      const [r] = await sql`select v.label as vlabel, d.name from drivers d, vehicles v where d.id = ${id} and v.id = ${vehicleId}`;
      label = r ? `${r.vlabel} · ${r.name}` : id;
    }
    const o = await tripOf(sql, id);
    const trip: Trip | null = o && {
      orderId: o.id, status: o.status, address: o.address, pickup: o.pickup, observation: o.observation,
      payment: o.payment, scheduledAt: o.scheduledAt?.toISOString() ?? null, ...tripInfo(o),
    };
    const until = (await activeSanctions(sql, now())).filter(s => s.driverId === id).map(s => s.until.getTime());
    return { label, trip, sanctionedUntil: until.length ? new Date(Math.max(...until)).toISOString() : null };
  });

  app.post<{ Params: { id: string }; Body: { amount: number } }>('/driver/orders/:id/meter', {
    onRequest: requireAuth('driver'),
    schema: {
      params: { type: 'object', required: ['id'], properties: { id: { type: 'string', maxLength: 100 } } },
      body: { type: 'object', additionalProperties: false, required: ['amount'], properties: { amount: { type: 'integer', minimum: 1, maximum: 10_000_000 } } },
    },
  }, async (req, reply) => {
    const order = await setMeterFare(sql, req.params.id, req.auth!.subjectId, req.body.amount);
    if (!order) return reply.code(404).send({ error: 'not_found' });
    app.hub.toOperators({ t: 'order', order });
    return reply.code(204).send();
  });
}
