import type { Sanction } from './types.js';

export function isSanctioned(driverId: string, sanctions: Sanction[], now: Date): boolean {
  return sanctions.some((s) => s.driverId === driverId && s.liftedAt === null && s.from <= now && now < s.until);
}
