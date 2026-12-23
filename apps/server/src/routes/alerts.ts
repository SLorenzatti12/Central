import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../auth.js';
import { ackAlert, closeAlert } from '../repos/alerts.js';
import { operatorUsername } from '../repos/people.js';

export async function alertRoutes(app: FastifyInstance): Promise<void> {
  const { sql } = app.deps;
  const now = () => app.deps.now?.() ?? new Date();
  const op = { onRequest: requireAuth('operator') };
  const params = { type: 'object', properties: { id: { type: 'string' } } } as const;
  const missing = async (id: string) => (await sql`select 1 from alerts where id = ${id}`).length === 0;

  app.post<{ Params: { id: string } }>('/alerts/:id/ack', { ...op, schema: { params } }, async (req, reply) => {
    const a = await ackAlert(sql, req.params.id, await operatorUsername(sql, req.auth!.subjectId), now());
    if (!a) return await missing(req.params.id) ? reply.code(404).send({ error: 'not_found' }) : reply.code(409).send({ error: 'already_acked' });
    app.hub.toOperators({ t: 'alert', alert: a });
    return a;
  });

  app.post<{ Params: { id: string }; Body: { note: string } }>(
    '/alerts/:id/close', { ...op, schema: { params, body: { type: 'object', additionalProperties: false, required: ['note'], properties: { note: { type: 'string', maxLength: 1000 } } } } },
    async (req, reply) => {
      const note = req.body.note.trim();
      if (!note) return reply.code(400).send({ error: 'note_required' });
      const a = await closeAlert(sql, req.params.id, await operatorUsername(sql, req.auth!.subjectId), note, now());
      if (!a) return await missing(req.params.id) ? reply.code(404).send({ error: 'not_found' }) : reply.code(409).send({ error: 'alert_not_closable' });
      app.fleet.setAlert(a.driverId, false);
      app.hub.toDriver(a.driverId, { t: 'alert', active: false });
      app.hub.toOperators({ t: 'alert', alert: a });
      app.hub.pushMovil(a.driverId);
      return a;
    });
}
