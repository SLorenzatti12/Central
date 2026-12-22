import { randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { bearer, requireAuth, sessionFromToken } from '../auth.js';
import { getMessage, insertMessage, messagesSince, toView, type MessageRow } from '../repos/messages.js';

const MAX_AUDIO = 2 * 1024 * 1024;

export async function messageRoutes(app: FastifyInstance): Promise<void> {
  const { sql, audioDir } = app.deps;
  const now = () => app.deps.now?.() ?? new Date();
  const op = { onRequest: requireAuth('operator') };
  const anyAuth = { onRequest: async (req: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => {
    const token = bearer(req);
    req.auth = token ? await sessionFromToken(sql, token) : null;
    if (!req.auth) return void reply.code(401).send({ error: 'unauthorized' });
  } };

  app.addContentTypeParser(/^audio\//, { parseAs: 'buffer', bodyLimit: MAX_AUDIO }, (_req, body, done) => done(null, body));

  const driverExists = async (id: string) => (await sql`select 1 from drivers where id = ${id}`).length > 0;

  /** Persiste primero y recién después avisa por sockets; el emisor siempre se refleja a los operadores. */
  const publish = async (m: MessageRow) => {
    await insertMessage(sql, m);
    const msg = toView(m);
    if (m.to === 'all') app.hub.toAllDrivers({ t: 'message', msg });
    else if (m.to !== 'operators') app.hub.toDriver(m.to, { t: 'message', msg });
    app.hub.toOperators({ t: 'message', msg });
    return msg;
  };

  app.post<{ Body: { to: string; text: string } }>(
    '/messages', { ...op, schema: { body: { type: 'object', additionalProperties: false, required: ['to', 'text'], properties: { to: { type: 'string', minLength: 1 }, text: { type: 'string', maxLength: 1000 } } } } },
    async (req, reply) => {
      const text = req.body.text.trim();
      if (!text) return reply.code(400).send({ error: 'text_required' });
      if (req.body.to !== 'all' && !await driverExists(req.body.to)) return reply.code(404).send({ error: 'not_found' });
      const msg = await publish({ id: randomUUID(), from: req.auth!.subjectId, to: req.body.to, text, audioFile: null, audioType: null, at: now() });
      return reply.code(201).send(msg);
    });

  app.post<{ Querystring: { to: string }; Body: Buffer }>(
    '/messages/audio', { onRequest: anyAuth.onRequest, bodyLimit: MAX_AUDIO, schema: { querystring: { type: 'object', additionalProperties: false, required: ['to'], properties: { to: { type: 'string', minLength: 1 } } } } },
    async (req, reply) => {
      const { to } = req.query; const auth = req.auth!;
      if (auth.kind === 'driver' ? to !== 'operators' : to === 'operators') return reply.code(403).send({ error: 'forbidden' });
      if (to !== 'all' && to !== 'operators' && !await driverExists(to)) return reply.code(404).send({ error: 'not_found' });
      if (!Buffer.isBuffer(req.body)) return reply.code(415).send({ error: 'audio_required' });
      if (req.body.length === 0) return reply.code(400).send({ error: 'empty_audio' });
      const audioType = (req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
      const sub = audioType.split('/')[1] ?? '';
      const ext = (sub === 'mpeg' ? 'mp3' : sub).replace(/[^a-z0-9]/g, '') || 'bin';
      const id = randomUUID(); const audioFile = `${id}.${ext}`;
      await mkdir(audioDir, { recursive: true });
      await writeFile(join(audioDir, audioFile), req.body);
      try {
        return reply.code(201).send(await publish({ id, from: auth.subjectId, to, text: null, audioFile, audioType, at: now() }));
      } catch (e) {
        await unlink(join(audioDir, audioFile)).catch(() => {}); // sin fila no debe quedar archivo huérfano
        throw e;
      }
    });

  app.get<{ Params: { id: string } }>('/audio/:id', { ...anyAuth, schema: { params: { type: 'object', properties: { id: { type: 'string' } } } } },
    async (req, reply) => {
      const m = await getMessage(sql, req.params.id);
      const a = req.auth!;
      // 404 también si no es destinatario/emisor: no se revela que el id existe.
      if (!m?.audioFile || (a.kind === 'driver' && m.to !== 'all' && m.to !== a.subjectId && m.from !== a.subjectId)) return reply.code(404).send({ error: 'not_found' });
      // shortcut: lee el archivo entero (<= 2 MB), sin streaming por rangos.
      const data = await readFile(join(audioDir, m.audioFile)).catch(e => (e.code === 'ENOENT' ? null : Promise.reject(e)));
      if (!data) return reply.code(404).send({ error: 'not_found' });
      reply.type(m.audioType ?? 'application/octet-stream').header('accept-ranges', 'bytes');
      // iOS AVPlayer only plays HTTP media when the server answers Range with 206.
      const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
      if (!r || (!r[1] && !r[2])) return reply.send(data);
      const start = r[1] ? Number(r[1]) : Math.max(0, data.length - Number(r[2]));
      const end = r[1] && r[2] ? Math.min(Number(r[2]), data.length - 1) : data.length - 1;
      if (start > end || start >= data.length) return reply.code(416).header('content-range', `bytes */${data.length}`).send();
      return reply.code(206).header('content-range', `bytes ${start}-${end}/${data.length}`).send(data.subarray(start, end + 1));
    });

  app.get<{ Querystring: { since?: string } }>('/messages', { ...anyAuth, schema: { querystring: { type: 'object', properties: { since: { type: 'string' } } } } },
    async (req, reply) => {
      const since = new Date(req.query.since ?? 0);
      if (Number.isNaN(since.getTime())) return reply.code(400).send({ error: 'invalid_since' });
      const a = req.auth!;
      return (await messagesSince(sql, since, a.kind === 'driver' ? a.subjectId : null)).map(toView);
    });
}
