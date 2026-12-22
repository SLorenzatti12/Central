import { describe, expect, it } from 'vitest';
import { dateTime, hhmm, hhmmss, whenLabel } from './time';

describe('time', () => {
  const iso = new Date(2026, 11, 22, 19, 2, 9).toISOString(); // hora local
  it('24 h', () => {
    expect(hhmm(iso)).toBe('19:02');
    expect(hhmmss(iso)).toBe('19:02:09');
    expect(dateTime(iso)).toContain('19:02:09');
  });
  it('fecha sólo si no es hoy', () => {
    expect(whenLabel(iso, new Date(2026, 11, 22, 8, 0))).toBe('19:02');
    expect(whenLabel(iso, new Date(2026, 11, 21, 8, 0))).toBe('22/12 19:02');
  });
});
