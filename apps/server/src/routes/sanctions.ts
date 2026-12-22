import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../auth.js';
import { activeSanctions, insertSanction, liftSanction } from '../repos/sanctions.js';

export async function sanctionRoutes(app: FastifyInstance): Promise<void> {
  const { sql } = app.deps;
  const now = () => app.deps.now?.() ?? new Date();
  const op = { onRequest: requireAuth('operator') };

  app.post<{ Body: { driverId: string; minutes: number; reason: string } }>(
    '/sanctions', { ...op, schema: { body: { type: 'object', additionalProperties: false, required: ['driverId', 'minutes', 'reason'], properties: {
      driverId: { type: 'string', minLength: 1 }, minutes: { type: 'integer', minimum: 1, maximum: 1440 }, reason: { type: 'string', maxLength: 300 } } } } },
    async (req, reply) => {
      const reason = req.body.reason.trim();
      if (!reason) return reply.code(400).send({ error: 'reason_required' });
      const [d] = await sql`select 1 from drivers where id = ${req.body.driverId}`;
      if (!d) return reply.code(404).send({ error: 'not_found' });
      const t = now();
      const s = await insertSanction(sql, {
        driverId: req.body.driverId, from: t, until: new Date(t.getTime() + req.body.minutes * 60_000),
        kind: 'manual', reason, createdBy: req.auth!.subjectId, liftedAt: null,
      });
      await app.dispatcher.announceSanction(s);
      return reply.code(201).send(s);
    });

  app.post<{ Params: { id: string } }>(
    '/sanctions/:id/lift', { ...op, schema: { params: { type: 'object', properties: { id: { type: 'string' } } } } },
    async (req, reply) => {
      const s = await liftSanction(sql, req.params.id, now());
      if (!s) {
        const [e] = await sql`select 1 from sanctions where id = ${req.params.id}`;
        return reply.code(e ? 409 : 404).send({ error: e ? 'already_lifted' : 'not_found' });
      }
      await app.dispatcher.announceSanction(s);
      return s;
    });

  app.get('/sanctions/active', op, async () => activeSanctions(sql, now()));
}
