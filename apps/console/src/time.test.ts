import { describe, expect, it } from 'vitest';
import { dateTime, hhmm, hhmmss, km, whenLabel } from './time';

describe('time', () => {
  const iso = new Date(2026, 11, 22, 19, 2, 9).toISOString(); // hora local
  it('24 h', () => {
    expect(hhmm(iso)).toBe('19:02');
    expect(hhmmss(iso)).toBe('19:02:09');
    expect(dateTime(iso)).toContain('19:02:09');
  });
  it('km con un decimal y coma', () => {
    expect(km(1250)).toBe('1,3 km');
    expect(km(800)).toBe('0,8 km');
    expect(km(null)).toBe('');
    expect(km(undefined as never)).toBe('');
    expect(km(1150)).toBe('1,2 km');
  });
  it('fecha sólo si no es hoy', () => {
    expect(whenLabel(iso, new Date(2026, 11, 22, 8, 0))).toBe('19:02');
    expect(whenLabel(iso, new Date(2026, 11, 21, 8, 0))).toBe('22/12 19:02');
  });
});
