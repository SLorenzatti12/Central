import type { Sql } from '../db.js';
import { hashPassword } from '../auth.js';

const checkPass = (p: string) => { if (p.length < 6) throw new Error('password must be at least 6 characters'); };

export interface PersonRow { id: string; username: string; passHash: string; active: boolean }
export interface OperatorRow extends PersonRow { role: 'operator' | 'admin' }
export interface DriverRow extends PersonRow { name: string }

export async function findOperatorByUsername(sql: Sql, username: string): Promise<OperatorRow | null> {
  const [r] = await sql`select id, username, pass_hash, role, active from operators where username = ${username}`;
  return r ? { id: r.id, username: r.username, passHash: r.pass_hash, role: r.role, active: r.active } : null;
}

export async function operatorUsername(sql: Sql, id: string): Promise<string | null> {
  const [r] = await sql`select username from operators where id = ${id}`;
  return r ? r.username : null;
}

export async function findDriverByUsername(sql: Sql, username: string): Promise<DriverRow | null> {
  const [r] = await sql`select id, username, pass_hash, name, active from drivers where username = ${username}`;
  return r ? { id: r.id, username: r.username, passHash: r.pass_hash, name: r.name, active: r.active } : null;
}

export async function vehiclesForDriver(sql: Sql, driverId: string): Promise<{ id: string; label: string }[]> {
  const rows = await sql`
    select v.id, v.label from driver_vehicles dv join vehicles v on v.id = dv.vehicle_id
    where dv.driver_id = ${driverId} and v.active order by v.id`;
  return rows.map(r => ({ id: r.id, label: r.label }));
}

export async function createOperator(sql: Sql, o: { id: string; username: string; password: string; role: 'operator' | 'admin'; active?: boolean }): Promise<void> {
  checkPass(o.password);
  await sql`insert into operators (id, username, pass_hash, role, active)
    values (${o.id}, ${o.username}, ${await hashPassword(o.password)}, ${o.role}, ${o.active ?? true})`;
}

export async function createDriver(sql: Sql, d: { id: string; username: string; password: string; name: string; active?: boolean }): Promise<void> {
  checkPass(d.password);
  await sql`insert into drivers (id, username, pass_hash, name, active)
    values (${d.id}, ${d.username}, ${await hashPassword(d.password)}, ${d.name}, ${d.active ?? true})`;
}

export async function createVehicle(sql: Sql, v: { id: string; plate: string; label: string }): Promise<void> {
  await sql`insert into vehicles (id, plate, label) values (${v.id}, ${v.plate}, ${v.label})`;
}

export async function linkDriverVehicle(sql: Sql, driverId: string, vehicleId: string): Promise<void> {
  await sql`insert into driver_vehicles (driver_id, vehicle_id) values (${driverId}, ${vehicleId}) on conflict do nothing`;
}
