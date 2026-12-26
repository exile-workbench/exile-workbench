// @layer unit. The stamp judge's own rules (S12a R19): the three refusals, the stale baseline and the first baseline.
import { describe, expect, it } from 'vitest';
import { judgeShopPoll, STALE_BASELINE_MS } from './judge.ts';

const NOW = 1_792_000_000_000;

describe('stamp judge', () => {
  it('seen 0, a null total and seen under total refuse with their texts, a baseline older than 21600000 ms re-bases and delists, and no baseline answers baseline true', () => {
    const base = { ts: NOW - 3_600_000, total: 40 };
    const of = (
      seen: number,
      total: number | null,
      baseline = base,
    ): ReturnType<typeof judgeShopPoll> =>
      judgeShopPoll({ seen, total, baseline, lastObserved: null, collapse: null, nowMs: NOW });

    expect(of(0, 0).refusal).toBe('the poll saw no listings');
    expect(of(10, null).refusal).toBe('the search reported no total');
    expect(of(30, 40).refusal).toBe('the enumeration is incomplete (30 of 40)');
    expect(of(40, 40)).toEqual({ refusal: null, baseline: true, collapse: null, delist: false });

    expect(of(40, 40, { ts: NOW - STALE_BASELINE_MS - 1, total: 40 })).toEqual({
      refusal: null,
      baseline: true,
      collapse: null,
      delist: true,
    });
    expect(of(40, 40, { ts: NOW - STALE_BASELINE_MS, total: 40 }).delist).toBe(false);

    expect(
      judgeShopPoll({
        seen: 40,
        total: 40,
        baseline: null,
        lastObserved: null,
        collapse: null,
        nowMs: NOW,
      }),
    ).toEqual({
      refusal: 'no previous complete enumeration to compare against',
      baseline: true,
      collapse: null,
      delist: false,
    });
  });
});
