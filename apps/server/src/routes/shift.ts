import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../auth.js';
import { closeShift, lastClosure, shiftSummary } from '../repos/shift.js';

const text = { type: 'string', maxLength: 5000 } as const;

export async function shiftRoutes(app: FastifyInstance): Promise<void> {
  const { sql } = app.deps;
  const now = () => app.deps.now?.() ?? new Date();
  const op = { onRequest: requireAuth('operator') };

  app.get('/shift/summary', op, async () => shiftSummary(sql, now()));

  app.post<{ Body: { lostItems: string; complaints: string; notes: string } }>(
    '/shift/close', { ...op, schema: { body: { type: 'object', additionalProperties: false, required: ['lostItems', 'complaints', 'notes'],
      properties: { lostItems: text, complaints: text, notes: text } } } },
    async (req, reply) => {
      const { lostItems, complaints, notes } = req.body;
      const c = await closeShift(sql, now(), req.auth!.subjectId, { lostItems: lostItems.trim(), complaints: complaints.trim(), notes: notes.trim() });
      return reply.code(201).send(c);
    });

  // Sin cierres previos responde { closure: null }.
  app.get('/shift/last', op, async () => ({ closure: await lastClosure(sql) }));
}
