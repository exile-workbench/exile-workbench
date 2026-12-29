// @layer unit. Window capacity per priority: the recorded trade2 search tier, the ninja window, the foreign burn horizons.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { capacityFor, type ForeignBurn } from './capacity.ts';
import { NINJA_WINDOWS } from './constants.ts';
import { parseRateHeaders } from './headers.ts';
import { resync } from './resync.ts';
import { createWindow, type LimitWindow } from './window.ts';

const TiersSchema = z.object({
  tiers: z.array(z.object({ name: z.string(), headers: z.record(z.string(), z.string()) })),
});

// The limiter holds a tier once an answer with that tier's headers (state 0) has resynced it.
const tierWindows = (name: string, nowMs: number): readonly LimitWindow[] => {
  const file = parseJson(
    readFixture('packages/trade/src/testing/fixtures/trade2-tiers.json'),
    TiersSchema,
    'trade2 tiers',
  );
  const tier = file.ok ? file.value.tiers.find((t) => t.name === name) : undefined;
  const parsed = tier === undefined ? null : parseRateHeaders(tier.headers, 200);
  if (parsed === null) {
    throw new Error(`tier ${name} missing from the fixture`);
  }
  return resync([], parsed, nowMs).windows;
};

describe('capacity', () => {
  it('the trade2 search tier with no foreign burn and state 0 gives click 3, 7, 14, 59, 599, agent 1, 7, 14, 59, 299 and background 1, 7, 14, 59, 539', () => {
    const windows = tierWindows('search', 0);

    expect(windows.map((w) => [w.rule, w.max])).toEqual([
      ['Account', 3],
      ['Ip', 8],
      ['Ip', 15],
      ['Ip', 60],
      ['Ip', 600],
    ]);
    expect(capacityFor(windows, { priority: 'click', foreignBurns: [], nowMs: 0 })).toEqual([
      3, 7, 14, 59, 599,
    ]);
    expect(capacityFor(windows, { priority: 'agent', foreignBurns: [], nowMs: 0 })).toEqual([
      1, 7, 14, 59, 299,
    ]);
    expect(capacityFor(windows, { priority: 'background', foreignBurns: [], nowMs: 0 })).toEqual([
      1, 7, 14, 59, 539,
    ]);
  });

  it('the trade2 fetch tier ties Account 6:4 with Ip 12:4 and the tie goes to the first window: click 6, 11, 15, 99, 999', () => {
    const windows = tierWindows('fetch', 0);

    expect(windows.map((w) => [w.rule, w.max, w.periodMs])).toEqual([
      ['Account', 6, 4000],
      ['Ip', 12, 4000],
      ['Ip', 16, 12000],
      ['Ip', 100, 300000],
      ['Ip', 1000, 10800000],
    ]);
    expect(capacityFor(windows, { priority: 'click', foreignBurns: [], nowMs: 0 })).toEqual([
      6, 11, 15, 99, 999,
    ]);
    expect(capacityFor(windows, { priority: 'background', foreignBurns: [], nowMs: 0 })).toEqual([
      4, 11, 15, 99, 899,
    ]);
  });

  it('two windows tied on the period: both reserves go to the first in window order, background 88 and 49', () => {
    const windows = [
      createWindow({ rule: 'Ip', max: 100, periodMs: 300000, timeoutMs: 300000 }),
      createWindow({ rule: 'Account', max: 50, periodMs: 300000, timeoutMs: 300000 }),
    ];
    expect(capacityFor(windows, { priority: 'background', foreignBurns: [], nowMs: 0 })).toEqual([
      88, 49,
    ]);
  });

  it('the same tier with 24 per hour foreign spend and one burn of 3 in the last 600000 ms gives click 2, 6, 11, 56, 527, agent 1, 6, 11, 56, 227 and background 1, 6, 11, 56, 467', () => {
    const now = 4000000;
    const windows = tierWindows('search', now);
    const foreignBurns: readonly ForeignBurn[] = [
      { at: now - 3000000, requests: 21 },
      { at: now - 100000, requests: 3 },
    ];

    expect(capacityFor(windows, { priority: 'click', foreignBurns, nowMs: now })).toEqual([
      2, 6, 11, 56, 527,
    ]);
    expect(capacityFor(windows, { priority: 'agent', foreignBurns, nowMs: now })).toEqual([
      1, 6, 11, 56, 227,
    ]);
    expect(capacityFor(windows, { priority: 'background', foreignBurns, nowMs: now })).toEqual([
      1, 6, 11, 56, 467,
    ]);
  });

  it('the lone ninja 4:60 window gives background 1 and click 4', () => {
    const windows = NINJA_WINDOWS.map((spec) => createWindow(spec));

    expect(capacityFor(windows, { priority: 'background', foreignBurns: [], nowMs: 0 })).toEqual([
      1,
    ]);
    expect(capacityFor(windows, { priority: 'click', foreignBurns: [], nowMs: 0 })).toEqual([4]);
  });

  it('a burn older than 600000 ms drops the burst term while the hourly term keeps it until 3600000 ms', () => {
    const windows = tierWindows('search', 0);
    const foreignBurns: readonly ForeignBurn[] = [{ at: 0, requests: 3 }];
    const click = (nowMs: number): readonly number[] =>
      capacityFor(windows, { priority: 'click', foreignBurns, nowMs });

    expect(click(599999)).toEqual([2, 6, 11, 56, 590]);
    expect(click(600000)).toEqual([3, 6, 13, 58, 590]);
    expect(click(3599999)).toEqual([3, 6, 13, 58, 590]);
    expect(click(3600000)).toEqual([3, 7, 14, 59, 599]);
  });

  it('a max 0 window has capacity 0 and the cold seed alone keeps background at 1', () => {
    const zero = [createWindow({ rule: 'Ip', max: 0, periodMs: 10000, timeoutMs: 60000 })];
    const seed = [createWindow({ rule: '', max: 1, periodMs: 5000, timeoutMs: 5000 })];

    expect(capacityFor(zero, { priority: 'click', foreignBurns: [], nowMs: 0 })).toEqual([0]);
    expect(capacityFor(seed, { priority: 'background', foreignBurns: [], nowMs: 0 })).toEqual([1]);
  });
});
