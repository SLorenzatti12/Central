import type { DispatchConfig, Sanction } from './types.js';

export function isSanctioned(driverId: string, sanctions: Sanction[], now: Date): boolean {
  return sanctions.some((s) => s.driverId === driverId && s.liftedAt === null && s.from <= now && now < s.until);
}

export function needsAutoSanction(rejectionTimes: Date[], lastAutoFrom: Date | null, now: Date, cfg: DispatchConfig): boolean {
  const start = now.getTime() - cfg.autoSanctionWindowMin * 60_000;
  const n = rejectionTimes.filter((t) => t.getTime() >= start && t <= now && (!lastAutoFrom || t > lastAutoFrom)).length;
  return n >= cfg.autoSanctionThreshold;
}
