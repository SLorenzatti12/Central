import type { DispatchConfig } from './types.js';

const BLOCK_M = 100;

/** Bajada de bandera + cuadras completas + la cuadra empezada a un porcentaje fijo. Pesos enteros. */
export function fareFor(meters: number, cfg: Pick<DispatchConfig, 'fareBase' | 'fareBlock' | 'farePartialPct'>): number {
  const started = meters % BLOCK_M > 0 ? cfg.farePartialPct / 100 : 0;
  return Math.round(cfg.fareBase + (Math.floor(meters / BLOCK_M) + started) * cfg.fareBlock);
}
