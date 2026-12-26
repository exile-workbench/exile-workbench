// @layer unit. The background search ceiling (R16): AC28 8 per rolling hour per identity, agent and click skip it.
import type { BankRequest } from './types.ts';
import { describe, expect, it } from 'vitest';
import { admit } from './admission.ts';
import { createBackgroundCeiling } from './background-ceiling.ts';
import { createWindow } from './window.ts';

const request = (priority: BankRequest['priority']): BankRequest => ({
  identity: 'own',
  family: 'search',
  priority,
  origin: 'test',
});

describe('background ceiling', () => {
  it('the 9th background search in an hour is refused background-ceiling with retryAfter oldest + 3600000 - now and an agent search is admitted', () => {
    const ceiling = createBackgroundCeiling();
    for (let i = 0; i < 8; i += 1) {
      ceiling.record(10000 + i * 1000);
    }
    const nowMs = 100000;
    const state = {
      windows: [createWindow({ rule: 'Ip', max: 8, periodMs: 10000, timeoutMs: 60000 })],
      foreignBurns: [],
      gateUntilMs: 0,
      aheadCount: 0,
      ceiling,
    };

    expect(ceiling.used(nowMs)).toBe(8);
    expect(ceiling.canGrant(nowMs)).toBe(false);
    expect(admit(request('background'), state, nowMs)).toEqual({
      kind: 'refused',
      reason: 'background-ceiling',
      retryAfterMs: 10000 + 3600000 - nowMs,
    });
    expect(admit(request('agent'), state, nowMs)).toEqual({
      kind: 'admitted',
      deadline: nowMs + 30000,
    });
  });

  it('frees the oldest entry exactly 3600000 ms after it and counts only searches the caller records', () => {
    const ceiling = createBackgroundCeiling([0, 1000, 2000, 3000, 4000, 5000, 6000, 7000]);

    expect(ceiling.canGrant(3599999)).toBe(false);
    expect(ceiling.retryAfterMs(3599999)).toBe(1);
    expect(ceiling.canGrant(3600000)).toBe(true);
    expect(ceiling.used(3600000)).toBe(7);
    expect(ceiling.retryAfterMs(3600000)).toBe(0);
  });

  it('seeded closed holds 8 entries at now for a whole hour', () => {
    const ceiling = createBackgroundCeiling([500]);
    ceiling.seedClosed(1000);

    expect(ceiling.used(1000)).toBe(8);
    expect(ceiling.entries()).toEqual([1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000]);
    expect(ceiling.canGrant(3600999)).toBe(false);
    expect(ceiling.canGrant(3601000)).toBe(true);
    expect(ceiling.used(3601000)).toBe(0);
  });
});
