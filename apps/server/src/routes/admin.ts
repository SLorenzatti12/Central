import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { DispatchConfig } from '@central/core';
import type { Sql } from '../db.js';
import { hashPassword, requireAuth } from '../auth.js';
import { fixesBetween } from '../repos/fixes.js';
import { getConfig, saveConfig } from '../repos/config.js';

const DRIVER_ATTRS = ['female_driver', 'transfer', 'debit', 'tickets'];
const VEHICLE_ATTRS = ['trunk', 'vip', 'ac', 'no_gnc', 'wheelchair'];
const str = { type: 'string', minLength: 1, maxLength: 200 };
const attrs = (en: string[]) => ({ type: 'array', uniqueItems: true, items: { enum: en } });
const lat = { type: 'number', minimum: -90, maximum: 90 };
const lon = { type: 'number', minimum: -180, maximum: 180 };
const idParams = { type: 'object', properties: { id: { type: 'string' } } };
const pwd = { type: 'string', minLength: 6, maxLength: 200 };

const driverProps = { username: str, name: str, attrs: attrs(DRIVER_ATTRS), vehicleIds: { type: 'array', items: { type: 'string' } }, active: { type: 'boolean' } };
const vehicleProps = { plate: str, label: str, attrs: attrs(VEHICLE_ATTRS), active: { type: 'boolean' } };
const placeProps = { name: str, address: str, lat, lon };
const body = (properties: object, required: string[], extra: object = {}) =>
  ({ type: 'object', additionalProperties: false, required, properties: { ...properties, ...extra } });
const int = (min: number, max?: number) => ({ type: 'integer', minimum: min, ...(max ? { maximum: max } : {}) });
const configBody = {
  type: 'object', additionalProperties: false, properties: {
    offerTimeoutSec: int(15, 300), scheduledLeadMin: int(0, 120), signalLostAfterSec: int(1),
    autoSanctionThreshold: int(1), autoSanctionWindowMin: int(1), autoSanctionDurationMin: int(1),
    fareBase: int(0, 1_000_000), fareBlock: int(0, 1_000_000), farePartialPct: int(0, 100),
    centralZone: { type: 'array', maxItems: 200, items: { type: 'object', required: ['lat', 'lon'], additionalProperties: false, properties: { lat, lon } } },
  },
};

const isCode = (e: unknown, code: string) => (e as { code?: string }).code === code;
const conflict = (reply: FastifyReply) => reply.code(409).send({ error: 'duplicate' });

export async function adminRoutes(app: FastifyInstance): Promise<void> {
  const { sql } = app.deps;
  const admin = { onRequest: requireAuth('admin') };

  app.get('/central-zone', { onRequest: requireAuth('operator') }, async () => ({ centralZone: app.getConfig().centralZone }));

  const driverOut = async (id: string) => {
    const [d] = await sql`select id, username, name, attrs, active from drivers where id = ${id}`;
    if (!d) return null;
    const v = await sql`select vehicle_id from driver_vehicles where driver_id = ${id} order by vehicle_id`;
    return { id: d.id, username: d.username, name: d.name, attrs: d.attrs, active: d.active, vehicleIds: v.map(x => x.vehicle_id) };
  };
  /** Reemplaza los vínculos; devuelve false si algún auto no existe. */
  const setLinks = async (tx: Sql, driverId: string, vehicleIds: string[]) => {
    const ids = [...new Set(vehicleIds)];
    const found = ids.length ? await tx`select id from vehicles where id in ${tx(ids)}` : [];
    if (found.length !== ids.length) return false;
    await tx`delete from driver_vehicles where driver_id = ${driverId}`;
    for (const v of ids) await tx`insert into driver_vehicles (driver_id, vehicle_id) values (${driverId}, ${v})`;
    return true;
  };

  app.get('/admin/drivers', admin, async () => {
    const ids = await sql`select id from drivers order by name`;
    return Promise.all(ids.map(r => driverOut(r.id)));
  });

  app.post<{ Body: { username: string; password: string; name: string; attrs?: string[]; vehicleIds?: string[]; active?: boolean } }>(
    '/admin/drivers', { ...admin, schema: { body: body(driverProps, ['username', 'password', 'name'], { password: pwd }) } }, async (req, reply) => {
      const b = req.body; const id = randomUUID();
      const hash = await hashPassword(b.password);
      try {
        await sql.begin(async tx => {
          await tx`insert into drivers (id, username, pass_hash, name, attrs, active)
            values (${id}, ${b.username}, ${hash}, ${b.name}, ${b.attrs ?? []}, ${b.active ?? true})`;
          if (!await setLinks(tx as unknown as Sql, id, b.vehicleIds ?? [])) throw new Error('unknown_vehicle'); // rollback
        });
      } catch (e) {
        if (isCode(e, '23505')) return conflict(reply);
        if ((e as Error).message === 'unknown_vehicle') return reply.code(400).send({ error: 'unknown_vehicle' });
        throw e;
      }
      return reply.code(201).send(await driverOut(id));
    });

  app.put<{ Params: { id: string }; Body: { username: string; password?: string; name: string; attrs?: string[]; vehicleIds?: string[]; active?: boolean } }>(
    '/admin/drivers/:id', { ...admin, schema: { params: idParams, body: body(driverProps, ['username', 'name'], { password: pwd }) } }, async (req, reply) => {
      const b = req.body; const { id } = req.params;
      const hash = b.password ? await hashPassword(b.password) : null;
      try {
        const res = await sql.begin(async tx => {
          const [d] = await tx`select attrs, active from drivers where id = ${id} for update`;
          if (!d) return 404;
          await tx`update drivers set username = ${b.username}, name = ${b.name}, attrs = ${b.attrs ?? d.attrs}, active = ${b.active ?? d.active},
            pass_hash = coalesce(${hash}, pass_hash) where id = ${id}`;
          if (b.vehicleIds && !await setLinks(tx as unknown as Sql, id, b.vehicleIds)) throw new Error('unknown_vehicle');
          return 200;
        });
        if (res === 404) return reply.code(404).send({ error: 'not_found' });
      } catch (e) {
        if (isCode(e, '23505')) return conflict(reply);
        if ((e as Error).message === 'unknown_vehicle') return reply.code(400).send({ error: 'unknown_vehicle' });
        throw e;
      }
      return driverOut(id);
    });

  const vehicleOut = (r: { id: string; plate: string; label: string; attrs: string[]; active: boolean }) =>
    ({ id: r.id, plate: r.plate, label: r.label, attrs: r.attrs, active: r.active });

  app.get('/admin/vehicles', admin, async () =>
    (await sql`select id, plate, label, attrs, active from vehicles order by label`).map(r => vehicleOut(r as never)));

  app.post<{ Body: { plate: string; label: string; attrs?: string[]; active?: boolean } }>(
    '/admin/vehicles', { ...admin, schema: { body: body(vehicleProps, ['plate', 'label']) } }, async (req, reply) => {
      const b = req.body; const id = randomUUID();
      try {
        await sql`insert into vehicles (id, plate, label, attrs, active) values (${id}, ${b.plate}, ${b.label}, ${b.attrs ?? []}, ${b.active ?? true})`;
      } catch (e) { if (isCode(e, '23505')) return conflict(reply); throw e; }
      return reply.code(201).send({ id, plate: b.plate, label: b.label, attrs: b.attrs ?? [], active: b.active ?? true });
    });

  app.put<{ Params: { id: string }; Body: { plate: string; label: string; attrs?: string[]; active?: boolean } }>(
    '/admin/vehicles/:id', { ...admin, schema: { params: idParams, body: body(vehicleProps, ['plate', 'label']) } }, async (req, reply) => {
      const b = req.body;
      try {
        const [r] = await sql`update vehicles set plate = ${b.plate}, label = ${b.label}, attrs = coalesce(${b.attrs ?? null}, attrs),
          active = coalesce(${b.active ?? null}, active) where id = ${req.params.id} returning id, plate, label, attrs, active`;
        return r ? vehicleOut(r as never) : reply.code(404).send({ error: 'not_found' });
      } catch (e) { if (isCode(e, '23505')) return conflict(reply); throw e; }
    });

  app.post<{ Body: { name: string; address: string; lat: number; lon: number } }>(
    '/admin/places', { ...admin, schema: { body: body(placeProps, ['name', 'address', 'lat', 'lon']) } }, async (req, reply) => {
      const b = req.body; const id = randomUUID();
      await sql`insert into places (id, name, address, lat, lon) values (${id}, ${b.name}, ${b.address}, ${b.lat}, ${b.lon})`;
      return reply.code(201).send({ id, ...b });
    });

  app.put<{ Params: { id: string }; Body: { name: string; address: string; lat: number; lon: number } }>(
    '/admin/places/:id', { ...admin, schema: { params: idParams, body: body(placeProps, ['name', 'address', 'lat', 'lon']) } }, async (req, reply) => {
      const b = req.body;
      const r = await sql`update places set name = ${b.name}, address = ${b.address}, lat = ${b.lat}, lon = ${b.lon} where id = ${req.params.id} returning id`;
      return r.length ? { id: req.params.id, ...b } : reply.code(404).send({ error: 'not_found' });
    });

  app.delete<{ Params: { id: string } }>('/admin/places/:id', { ...admin, schema: { params: idParams } }, async (req, reply) => {
    const r = await sql`delete from places where id = ${req.params.id} returning id`;
    return r.length ? reply.code(204).send() : reply.code(404).send({ error: 'not_found' });
  });

  app.get<{ Querystring: { driverId: string; from: string; to: string } }>('/admin/tracks', {
    ...admin, schema: { querystring: { type: 'object', required: ['driverId', 'from', 'to'], properties: { driverId: str, from: { type: 'string' }, to: { type: 'string' } } } },
  }, async (req, reply) => {
    const from = new Date(req.query.from); const to = new Date(req.query.to);
    if (isNaN(+from) || isNaN(+to) || to < from) return reply.code(400).send({ error: 'invalid_range' });
    if (+to - +from > 24 * 3600_000) return reply.code(400).send({ error: 'range_too_long' });
    return { points: await fixesBetween(sql, req.query.driverId, from, to) };
  });

  app.get('/admin/config', admin, async () => getConfig(sql));

  app.put<{ Body: Partial<DispatchConfig> }>('/admin/config', { ...admin, schema: { body: configBody } }, async (req, reply) => {
    const z = req.body.centralZone;
    if (z && z.length > 0 && z.length < 3) return reply.code(400).send({ error: 'centralZone needs at least 3 points or none' });
    await saveConfig(sql, req.body);
    app.deps.config.current = await getConfig(sql);
    return app.deps.config.current;
  });

  app.get<{ Querystring: { q?: string } }>('/places', { onRequest: requireAuth('operator'), schema: { querystring: { type: 'object', properties: { q: { type: 'string', maxLength: 100 } } } } }, async req => {
    const pat = `%${(req.query.q ?? '').replace(/[\\%_]/g, '\\$&')}%`;
    return sql`select id, name, address, lat, lon from places where name ilike ${pat} order by name limit 20`;
  });
}
