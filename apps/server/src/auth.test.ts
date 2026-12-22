import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from './auth.js';

describe('passwords', () => {
  it('hash verifies and rejects wrong password', async () => {
    const h = await hashPassword('secreto1');
    expect(h.split('$')).toHaveLength(3);
    expect(h.startsWith('scrypt$')).toBe(true);
    expect(await verifyPassword('secreto1', h)).toBe(true);
    expect(await verifyPassword('secreto2', h)).toBe(false);
    expect(await verifyPassword('x', 'garbage')).toBe(false);
  });
  it('same password hashes differently (salted)', async () => {
    expect(await hashPassword('secreto1')).not.toBe(await hashPassword('secreto1'));
  });
});
