import { randomUUID } from 'node:crypto';
import { summarizeShift, type ShiftSummary } from '@central/core';
import type { Sql } from '../db.js';
import { ordersBetween } from './orders.js';

export interface ShiftClosure {
  id: string; operatorId: string; from: Date; closedAt: Date; summary: ShiftSummary;
  lostItems: string; complaints: string; notes: string;
}

const toClosure = (r: Record<string, any>): ShiftClosure => ({
  id: r.id, operatorId: r.operator_id, from: r.from_at, closedAt: r.closed_at, summary: r.summary,
  lostItems: r.lost_items, complaints: r.complaints, notes: r.notes,
});

export async function lastClosure(sql: Sql): Promise<ShiftClosure | null> {
  const [r] = await sql`select * from shift_closures order by closed_at desc limit 1`;
  return r ? toClosure(r) : null;
}

/** Ventana del turno: desde el último cierre (o 12 h atrás) hasta ahora. */
export async function shiftSummary(sql: Sql, now: Date): Promise<{ from: Date; to: Date; summary: ShiftSummary }> {
  const from = (await lastClosure(sql))?.closedAt ?? new Date(now.getTime() - 12 * 3_600_000);
  return { from, to: now, summary: summarizeShift(await ordersBetween(sql, from, now), from, now) };
}

/** Cierra el turno; el lock de transacción serializa cierres concurrentes para que las ventanas no se solapen. */
export async function closeShift(sql: Sql, now: Date, operatorId: string, f: { lostItems: string; complaints: string; notes: string }): Promise<ShiftClosure> {
  return sql.begin(async (tx) => {
    const t = tx as unknown as Sql;
    await t`select pg_advisory_xact_lock(hashtext('shift_close'))`;
    const { from, summary } = await shiftSummary(t, now);
    const [r] = await t`insert into shift_closures (id, operator_id, from_at, closed_at, summary, lost_items, complaints, notes)
      values (${randomUUID()}, ${operatorId}, ${from}, ${now}, ${t.json(summary as any)}, ${f.lostItems}, ${f.complaints}, ${f.notes}) returning *`;
    return toClosure(r!);
  });
}
