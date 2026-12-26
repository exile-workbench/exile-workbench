// @layer unit. S48 R11 / AC12: Status.plugins is four counts only, exact-optional, and holds no plugin name or error.
import { describe, expect, it } from 'vitest';
import { m1Status } from '../../fixtures/m1-status.ts';
import { parseStatus } from './status.ts';

describe('status plugins', () => {
  it('counts only, no name, optional', () => {
    const status = m1Status();
    const counts = { ready: 2, failed: 1, off: 3, identities: 4 };
    const ok = (plugins: unknown): boolean => parseStatus({ ...status, plugins }).ok;

    expect(Object.hasOwn(status, 'plugins')).toBe(false);
    expect(parseStatus(status).ok).toBe(true);
    expect(ok(counts)).toBe(true);
    expect(ok({ ...counts, name: 'fixture-plugin' })).toBe(false);
    expect(ok({ ...counts, names: ['fixture-plugin'] })).toBe(false);
    expect(ok({ ...counts, error: 'register: throws' })).toBe(false);
    expect(ok({ ready: 1, failed: 0, off: 0 })).toBe(false);
    expect(ok({ ...counts, off: -1 })).toBe(false);
    expect(ok({ ...counts, ready: 1.5 })).toBe(false);
    expect(ok([counts])).toBe(false);
  });
});
