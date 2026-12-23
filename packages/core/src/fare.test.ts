import { describe, expect, it } from 'vitest';
import { fareFor } from './fare.js';
import { DEFAULT_CONFIG } from './types.js';

describe('fareFor', () => {
  it.each([[0, 2200], [1, 2970], [99, 2970], [100, 3300], [101, 4070], [350, 6270], [2000, 24200]])('%i m = $%i', (m, pesos) => {
    expect(fareFor(m, DEFAULT_CONFIG)).toBe(pesos);
  });
  it('usa la tarifa configurada y redondea a pesos enteros', () => {
    expect(fareFor(150, { fareBase: 1000, fareBlock: 333, farePartialPct: 50 })).toBe(1500);
  });
});
