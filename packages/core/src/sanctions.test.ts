import { describe, it, expect } from 'vitest';
import { isSanctioned, needsAutoSanction } from './sanctions.js';
import { DEFAULT_CONFIG, type Sanction } from './types.js';

const now = new Date('2026-01-01T12:00:00Z');
const mkSanction = (p: Partial<Sanction> = {}): Sanction => ({
  id: 's1', driverId: 'd1', from: new Date(now.getTime() - 60_000), until: new Date(now.getTime() + 60_000),
  kind: 'auto', reason: 'x', createdBy: null, liftedAt: null, ...p,
});

describe('isSanctioned', () => {
  it('active sanction blocks until "until"', () => {
    expect(isSanctioned('d1', [mkSanction()], now)).toBe(true);
    const until = new Date(now.getTime() + 60_000);
    expect(isSanctioned('d1', [mkSanction()], until)).toBe(false);
  });
  it('lifted sanction does not block', () => {
    expect(isSanctioned('d1', [mkSanction({ liftedAt: now })], now)).toBe(false);
  });
  it('ignores other drivers and future sanctions', () => {
    expect(isSanctioned('d2', [mkSanction()], now)).toBe(false);
    expect(isSanctioned('d1', [mkSanction({ from: new Date(now.getTime() + 1) })], now)).toBe(false);
  });
});

describe('needsAutoSanction', () => {
  const min = (m: number) => new Date(now.getTime() - m * 60_000);
  it('3 rejections in 60 min triggers', () => {
    expect(needsAutoSanction([min(50), min(20), min(1)], null, now, DEFAULT_CONFIG)).toBe(true);
    expect(needsAutoSanction([min(20), min(1)], null, now, DEFAULT_CONFIG)).toBe(false);
  });
  it('rejections older than window ignored', () => {
    expect(needsAutoSanction([min(90), min(20), min(1)], null, now, DEFAULT_CONFIG)).toBe(false);
  });
  it('rejections before last auto sanction ignored', () => {
    expect(needsAutoSanction([min(50), min(20), min(1)], min(10), now, DEFAULT_CONFIG)).toBe(false);
    expect(needsAutoSanction([min(50), min(20), min(1)], min(30), now, DEFAULT_CONFIG)).toBe(false);
    expect(needsAutoSanction([min(50), min(20), min(8), min(1)], min(30), now, DEFAULT_CONFIG)).toBe(true);
  });
});
