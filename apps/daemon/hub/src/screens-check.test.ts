// @layer unit. S14 R10: the screens contract check fails naming an id registered with no component and a component with no registration.
import { describe, expect, it } from 'vitest';
import { checkScreens } from './screens-check.ts';

describe('checkScreens', () => {
  it('a registered id with no component and a component with no registration each fail naming the id, equal sets pass', () => {
    expect(checkScreens(['logs', 'jobs'], ['jobs', 'logs'])).toEqual({
      ok: true,
      value: undefined,
    });
    expect(checkScreens([], [])).toEqual({ ok: true, value: undefined });

    const missing = checkScreens(['logs', 'jobs'], ['logs']);
    expect(missing.ok).toBe(false);
    expect(missing.ok ? '' : missing.error).toContain('jobs');

    const orphan = checkScreens(['logs'], ['logs', 'economy']);
    expect(orphan.ok).toBe(false);
    expect(orphan.ok ? '' : orphan.error).toContain('economy');
  });
});
