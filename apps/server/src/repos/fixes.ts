import type { Sql } from '../db.js';

export async function insertFix(sql: Sql, f: { driverId: string; vehicleId: string; at: Date; lat: number; lon: number }): Promise<void> {
  await sql`insert into fixes (driver_id, vehicle_id, at, lat, lon) values (${f.driverId}, ${f.vehicleId}, ${f.at}, ${f.lat}, ${f.lon})`;
}

export async function fixesBetween(sql: Sql, driverId: string, from: Date, to: Date): Promise<{ at: string; lat: number; lon: number }[]> {
  const rows = await sql`select at, lat, lon from fixes where driver_id = ${driverId} and at >= ${from} and at <= ${to} order by at, id`;
  return rows.map(r => ({ at: (r.at as Date).toISOString(), lat: r.lat as number, lon: r.lon as number }));
}
