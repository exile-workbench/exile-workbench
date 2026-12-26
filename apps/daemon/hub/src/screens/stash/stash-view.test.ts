// @layer unit. S31 AC8, R5, R6, R8: the Stash view's empty states, total, chart points, tab types and refusal texts.
import { describe, expect, it } from 'vitest';
import { statusOf } from '../../hub-daemon.testing.ts';
import {
  chartOf,
  divinesOf,
  stashWatchOff,
  tabTypeText,
  trackFailureText,
  wealthOf,
  type StashSnapshot,
} from './stash-view.ts';

const AT = new Date(2026, 10, 30, 14, 5).getTime();

const snapshot = (over: Partial<StashSnapshot>): StashSnapshot => ({
  id: 1,
  takenAtMs: AT,
  closedAtMs: AT + 1,
  complete: true,
  totalChaos: 400,
  divineChaos: 200,
  passAtMs: null,
  tabsWalked: 1,
  error: null,
  ...over,
});

describe('Stash empty states', () => {
  it('no snapshot paints no stash snapshot yet, and stash-watch-poe1 absent from /status.workers or disabled is a watch that is off', () => {
    expect(wealthOf([])).toEqual({ kind: 'none', text: 'no stash snapshot yet' });
    expect(wealthOf([snapshot({ complete: null }), snapshot({ complete: false })])).toEqual({
      kind: 'none',
      text: 'no complete stash snapshot yet',
    });
    const on = statusOf({ workers: ['stash-watch-poe1'] });
    const disabled = on.workers.map((w) => ({ ...w, enabled: false }));
    expect(stashWatchOff(on)).toBe(false);
    expect(stashWatchOff({ workers: disabled })).toBe(true);
    expect(stashWatchOff(statusOf({ workers: ['stash-watch-poe2'] }))).toBe(true);
  });
});

describe('Stash view', () => {
  it('the total is the newest complete snapshot, its divines null without a rate, and no pass reads null', () => {
    const open = snapshot({ id: 3, complete: null, totalChaos: null });
    expect(wealthOf([open, snapshot({ id: 2, totalChaos: 500 }), snapshot({ id: 1 })])).toEqual({
      kind: 'total',
      chaos: 500,
      divines: 2.5,
      takenAt: '30.11.2026 14:05',
      passAt: null,
      caption: 'priced items only, the cheapest line where several fit one item',
    });
    expect(divinesOf({ totalChaos: 5, divineChaos: null })).toBeNull();
    expect(divinesOf({ totalChaos: 5, divineChaos: 0 })).toBeNull();
    expect(divinesOf({ totalChaos: null, divineChaos: 200 })).toBeNull();
    expect(divinesOf({ totalChaos: 0, divineChaos: 200 })).toBe(0);
  });

  it('the chart holds the complete snapshots oldest first, a gap inside kept as null and unknown ends cut', () => {
    const totals = [null, 5, null, 4, 3, null];
    const list = totals.map((totalChaos, id) => snapshot({ id: id + 1, totalChaos }));
    const partial = snapshot({ complete: false, totalChaos: null });
    expect(chartOf([partial, ...list]).map((p) => p.chaos)).toEqual([3, 4, null, 5]);
    const open = snapshot({ complete: false, totalChaos: 99 });
    expect(chartOf([snapshot({ id: 2 }), open, snapshot({})]).map((p) => p.chaos)).toEqual([
      400, 400,
    ]);
    expect(chartOf([snapshot({ totalChaos: 7 })])).toEqual([{ takenAtMs: AT, chaos: 7 }]);
    expect(chartOf([snapshot({ totalChaos: null })])).toEqual([]);
    expect(chartOf([])).toEqual([]);
  });

  // TS-MOD-27: a pass that priced none of the items is no value, an empty stash is worth 0, a priced one says how many.
  it('the counts: a pass that priced none of N reads unknown, some priced read K of N, an empty stash 0, no counts the old caption', () => {
    const total = (over: Partial<StashSnapshot>) => wealthOf([snapshot(over)]);
    expect(total({ totalChaos: 0, itemCounts: { priced: 0, total: 1472 } })).toMatchObject({
      chaos: null,
      divines: null,
      caption: 'the poe.ninja pass priced none of the 1,472 items',
    });
    expect(total({ totalChaos: 0, itemCounts: { priced: 0, total: 1 } })).toMatchObject({
      caption: 'the poe.ninja pass priced none of the 1 item',
    });
    expect(total({ totalChaos: 400, itemCounts: { priced: 12, total: 1472 } })).toMatchObject({
      chaos: 400,
      divines: 2,
      caption: 'priced 12 of 1,472 items, the cheapest line where several fit one item',
    });
    expect(total({ totalChaos: 0, itemCounts: { priced: 0, total: 0 } })).toMatchObject({
      chaos: 0,
      divines: 0,
      caption: 'the walked tabs hold no item',
    });
    const before = 'priced items only, the cheapest line where several fit one item';
    expect(total({ totalChaos: 0 })).toMatchObject({ chaos: 0, caption: before });
    expect(
      total({ totalChaos: null, divineChaos: null, itemCounts: { priced: 0, total: 9 } }),
    ).toMatchObject({ chaos: null, caption: before });
  });

  it('the chart draws a snapshot whose pass priced none of its items as a gap, never a 0, and an empty stash as 0', () => {
    const none = { totalChaos: 0, itemCounts: { priced: 0, total: 5 } } as const;
    const list = [
      snapshot({ id: 4, totalChaos: 300 }),
      snapshot({ id: 3, ...none }),
      snapshot({ id: 2, totalChaos: 0, itemCounts: { priced: 0, total: 0 } }),
      snapshot({ id: 1, ...none }),
    ];
    expect(chartOf(list).map((p) => p.chaos)).toEqual([0, null, 300]);
  });

  it('a tab type reads as words and an unknown one as it is', () => {
    expect(['PremiumStash', 'DivinationCardStash', 'Stash', 'Quad'].map(tabTypeText)).toEqual([
      'Premium',
      'Divination card',
      'Stash',
      'Quad',
    ]);
  });

  it('an answer that does not parse names the failure', () => {
    expect(trackFailureText({ kind: 'unparsed', detail: 'tabs: bad' })).toBe(
      "the daemon's answer did not parse: tabs: bad",
    );
    expect(trackFailureText({ kind: 'refused', status: 500, error: null })).toBe(
      'the daemon refused: HTTP 500',
    );
  });
});
