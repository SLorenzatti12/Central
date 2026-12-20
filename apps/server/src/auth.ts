import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { DispatchConfig } from '@central/core';
import type { Sql } from './db.js';
import type { AppDeps } from './app.js';

export interface Auth { kind: 'operator' | 'admin' | 'driver'; subjectId: string; vehicleId: string | null }
declare module 'fastify' {
  interface FastifyRequest { auth: Auth | null }
  interface FastifyInstance { deps: AppDeps & { config: { current: DispatchConfig } }; getConfig(): DispatchConfig }
}

const scryptAsync = (p: string, salt: Buffer): Promise<Buffer> =>
  new Promise((res, rej) => scrypt(p, salt, 64, (e, k) => (e ? rej(e) : res(k))));

export async function hashPassword(p: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('base64')}$${(await scryptAsync(p, salt)).toString('base64')}`;
}

export async function verifyPassword(p: string, stored: string): Promise<boolean> {
  const [alg, s, h] = stored.split('$');
  if (alg !== 'scrypt' || !s || !h) return false;
  const want = Buffer.from(h, 'base64');
  const got = await scryptAsync(p, Buffer.from(s, 'base64'));
  return got.length === want.length && timingSafeEqual(got, want);
}

export const newToken = (): string => randomBytes(32).toString('base64url');

/** Sesión vigente (no revocada, persona activa) o null. Reusable para WebSocket. */
export async function sessionFromToken(sql: Sql, token: string): Promise<Auth | null> {
  const [r] = await sql`
    select s.kind, s.subject_id, s.vehicle_id, o.role
    from sessions s
    left join operators o on s.kind = 'operator' and o.id = s.subject_id and o.active
    left join drivers d on s.kind = 'driver' and d.id = s.subject_id and d.active
    where s.token = ${token} and s.revoked_at is null and (o.id is not null or d.id is not null)`;
  if (!r) return null;
  return { kind: r.kind === 'driver' ? 'driver' : r.role === 'admin' ? 'admin' : 'operator', subjectId: r.subject_id, vehicleId: r.vehicle_id };
}

export const bearer = (req: FastifyRequest): string | null => req.headers.authorization?.match(/^Bearer (.+)$/)?.[1] ?? null;

/** 'admin' ⊂ 'operator': el admin también pasa donde se pide operador. */
export const requireAuth = (kind: 'operator' | 'driver' | 'admin') =>
  async function (req: FastifyRequest, reply: FastifyReply): Promise<void> {
    const token = bearer(req);
    const auth = token ? await sessionFromToken(req.server.deps.sql, token) : null;
    if (!auth) return void reply.code(401).send({ error: 'unauthorized' });
    const ok = kind === 'driver' ? auth.kind === 'driver' : kind === 'admin' ? auth.kind === 'admin' : auth.kind !== 'driver';
    if (!ok) return void reply.code(403).send({ error: 'forbidden' });
    req.auth = auth;
  };
