import type { FastifyInstance } from 'fastify';
import { bearer, hashPassword, newToken, verifyPassword } from '../auth.js';
import { findDriverByUsername, findOperatorByUsername, vehiclesForDriver } from '../repos/people.js';

// Hash de relleno: se verifica igual cuando el usuario no existe, para no filtrar su existencia por tiempo.
const dummyHash = hashPassword('dummy-password');
const INVALID = { error: 'invalid_credentials' };

const loginBody = (extra: object = {}) => ({
  type: 'object', required: ['username', 'password'],
  properties: { username: { type: 'string', minLength: 1, maxLength: 100 }, password: { type: 'string', minLength: 1, maxLength: 200 }, ...extra },
});

export async function authRoutes(app: FastifyInstance): Promise<void> {
  const { sql } = app.deps;

  app.post<{ Body: { username: string; password: string } }>(
    '/auth/operator/login', { schema: { body: loginBody() } }, async (req, reply) => {
      const op = await findOperatorByUsername(sql, req.body.username);
      const ok = await verifyPassword(req.body.password, op?.passHash ?? await dummyHash);
      if (!op || !op.active || !ok) return reply.code(401).send(INVALID);
      const token = newToken();
      await sql`insert into sessions (token, kind, subject_id) values (${token}, 'operator', ${op.id})`;
      return { token, role: op.role };
    });

  app.post<{ Body: { username: string; password: string; vehicleId?: string } }>(
    '/auth/driver/login', { schema: { body: loginBody({ vehicleId: { type: 'string', maxLength: 100 } }) } }, async (req, reply) => {
      const d = await findDriverByUsername(sql, req.body.username);
      const ok = await verifyPassword(req.body.password, d?.passHash ?? await dummyHash);
      if (!d || !d.active || !ok) return reply.code(401).send(INVALID);

      const vehicles = await vehiclesForDriver(sql, d.id);
      const wanted = req.body.vehicleId;
      if (wanted && !vehicles.some(v => v.id === wanted)) return reply.code(409).send({ error: 'vehicle_not_allowed' });
      if (!wanted && vehicles.length === 0) return reply.code(409).send({ error: 'no_vehicle' });
      if (!wanted && vehicles.length > 1) return reply.code(409).send({ error: 'choose_vehicle', vehicles });
      const vehicleId = wanted ?? vehicles[0]!.id;

      const token = newToken();
      try {
        await sql.begin(async tx => {
          // Reconexión del mismo chofer (p. ej. reinicio del teléfono): libera su sesión anterior.
          await tx`update sessions set revoked_at = now() where kind = 'driver' and subject_id = ${d.id} and revoked_at is null`;
          await tx`insert into sessions (token, kind, subject_id, vehicle_id) values (${token}, 'driver', ${d.id}, ${vehicleId})`;
        });
      } catch (e) {
        if ((e as { code?: string }).code === '23505') return reply.code(409).send({ error: 'vehicle_in_use' });
        throw e;
      }
      return { token, vehicleId };
    });

  app.post('/auth/logout', async (req, reply) => {
    const token = bearer(req);
    const r = token ? await sql`update sessions set revoked_at = now() where token = ${token} and revoked_at is null returning kind, subject_id` : [];
    if (r.length === 0) return reply.code(401).send({ error: 'unauthorized' });
    if (r[0]!.kind === 'driver') app.hub.removeDriver(r[0]!.subject_id);
    return { ok: true };
  });
}
