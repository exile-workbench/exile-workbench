// @layer unit. The wait estimate (R18): AC32 the cold seed, a gate and the recorded trade2 search tier.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { estimateWait } from './estimate.ts';
import { parseRateHeaders } from './headers.ts';
import { resync } from './resync.ts';
import { createWindow, type LimitWindow } from './window.ts';

const TiersSchema = z.object({
  tiers: z.array(z.object({ name: z.string(), headers: z.record(z.string(), z.string()) })),
});

const searchTier = (): readonly LimitWindow[] => {
  const file = parseJson(
    readFixture('packages/trade/src/testing/fixtures/trade2-tiers.json'),
    TiersSchema,
    'trade2 tiers',
  );
  const tier = file.ok ? file.value.tiers.find((t) => t.name === 'search') : undefined;
  const parsed = tier === undefined ? null : parseRateHeaders(tier.headers, 200);
  if (parsed === null) {
    throw new Error('search tier missing from the fixture');
  }
  return resync([], parsed, 0).windows;
};

// One grant across the family: a slot held in every window at the pass, settled when its save resolved.
const grant = (windows: readonly LimitWindow[], resolvedAtMs: number): void => {
  for (const w of windows) {
    w.settle(w.hold(), resolvedAtMs);
  }
};

const clickWait = (windows: readonly LimitWindow[], count: number, gateLeftMs = 0): number =>
  estimateWait(windows, { priority: 'click', foreignBurns: [], count, gateLeftMs, nowMs: 0 });

describe('estimate', () => {
  it('the cold seed after one grant is 5500 ms for 1 and 16500 ms for 3, a 60000 ms gate adds to 60000 and 65500, and the trade2 search tier with 3 click grants is 5500 ms for 1 and 11000 ms for 4', () => {
    const seed = [createWindow({ rule: '', max: 1, periodMs: 5000, timeoutMs: 5000 })];
    grant(seed, 0);
    const tier = searchTier();
    grant(tier, 0);
    grant(tier, 0);
    grant(tier, 0);

    expect(clickWait(seed, 1)).toBe(5500);
    expect(clickWait(seed, 3)).toBe(16500);
    expect(clickWait(seed, 1, 60000)).toBe(60000);
    expect(clickWait(seed, 2, 60000)).toBe(65500);
    expect(clickWait(tier, 1)).toBe(5500);
    expect(clickWait(tier, 4)).toBe(11000);
  });

  it('answers 21600000 ms when any window has capacity 0', () => {
    const windows = [
      createWindow({ rule: 'Ip', max: 8, periodMs: 10000, timeoutMs: 60000 }),
      createWindow({ rule: 'Ip', max: 0, periodMs: 60000, timeoutMs: 60000 }),
    ];

    expect(clickWait(windows, 1)).toBe(21600000);
  });

  it('counts a held slot as released one period plus pad after now and leaves the windows untouched', () => {
    const seed = createWindow({ rule: '', max: 1, periodMs: 5000, timeoutMs: 5000 });
    seed.hold();

    expect(clickWait([seed], 1)).toBe(5500);
    expect(seed.pending()).toBe(1);
    expect(seed.releases()).toEqual([]);
  });

  it('is 0 for a free family with no gate', () => {
    expect(clickWait(searchTier(), 1)).toBe(0);
  });
});
