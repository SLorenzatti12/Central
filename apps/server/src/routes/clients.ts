import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../auth.js';
import { getClientNote, setClientNote } from '../repos/clients.js';

const params = { type: 'object', properties: { phone: { type: 'string', maxLength: 40 } } };

export async function clientRoutes(app: FastifyInstance): Promise<void> {
  const { sql } = app.deps;
  const op = { onRequest: requireAuth('operator') };
  const digits = (p: string) => p.replace(/\D/g, '');

  app.get<{ Params: { phone: string } }>('/clients/:phone/note', { ...op, schema: { params } },
    async req => {
      const phone = digits(req.params.phone);
      return { note: phone ? await getClientNote(sql, phone) : null };
    });

  app.put<{ Params: { phone: string }; Body: { note: string } }>('/clients/:phone/note',
    { ...op, schema: { params, body: { type: 'object', additionalProperties: false, required: ['note'], properties: { note: { type: 'string', maxLength: 500 } } } } },
    async (req, reply) => {
      const phone = digits(req.params.phone);
      if (!phone) return reply.code(400).send({ error: 'phone_required' });
      return { note: await setClientNote(sql, phone, req.body.note.trim(), app.deps.now?.() ?? new Date(), req.auth!.subjectId) };
    });
}
