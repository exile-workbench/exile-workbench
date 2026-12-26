// @layer unit. S13 R25, AC29: the noise batch buys one search only on a thin opening with more than 2 stats, no quorum
// and a learned droppable key under 1.3, and takes at most active minus 2 stats in drop order.
import { QueryIdSchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { drive } from '../testing/drive.ts';
import { inputOf, listingOf, ratesOf, scriptedMarket, searchOf } from '../testing/market.ts';
import type { LiquidityView, StatFilter } from '../types.ts';
import type { HeldRung } from '../walk/anchor-take.ts';
import { newRunState, type RunState } from '../walk/state.ts';
import { noiseBatch, noiseOf } from './noise-batch.ts';

const statOf = (n: number): StatFilter => ({
  tradeIds: [`explicit.stat_${String(n)}`],
  text: `text of ${String(n)}`,
  statRef: `Fixture line ${String(n)}`,
  tag: 'explicit',
  roll: { min: 10, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
  option: null,
  sourceTiers: [null],
  hidden: false,
  disabled: false,
});

const FOUR = [statOf(1), statOf(2), statOf(3), statOf(4)] as const;
const CTX = { nowMs: 0, rates: ratesOf({}), ownAccounts: [] } as const;
const Q0 = QueryIdSchema.parse('q0');
const listings = Array.from({ length: 30 }, (_, n) =>
  listingOf({ id: `l${String(n)}`, amount: 10, currency: 'chaos', account: 'Stranger#1' }),
);

const learnedAll = (stats: readonly StatFilter[], ewma = 1): LiquidityView =>
  // 200 samples: the blended key (200 e + 3 prior) / 203 sits just over e.
  new Map(stats.map((stat) => [stat.tradeIds[0] ?? '', { ewma, samples: 200 }]));

const heldOf = (stats: readonly StatFilter[], total: number): HeldRung => ({
  after: 'dial',
  request: searchOf(inputOf(stats), stats),
  queryId: Q0,
  ids: [],
  total,
  stepIndex: 0,
});

const stateOf = (
  stats: readonly StatFilter[],
  liquidity: LiquidityView,
  verdict: { readonly quorum: boolean } = { quorum: false },
): RunState => {
  const state = newRunState(inputOf(stats), { tierTable: null, liquidity });
  state.spend.searches = 1;
  state.quorumVerdicts.set(Q0, verdict.quorum);
  return state;
};

const run = (state: RunState, stats: readonly StatFilter[], total: number) =>
  drive(
    noiseBatch(state, inputOf(stats), { ...CTX, held: heldOf(stats, total) }),
    scriptedMarket([30], listings),
  );

describe('noise batch', () => {
  it('no batch search is bought when the opening total is at least TARGET_COMPARABLES, when 2 stats are active, when the quorum settles, or when no droppable key is learned under 1.3, and the batch takes at most active minus 2 stats in drop order', () => {
    expect(run(stateOf(FOUR, learnedAll(FOUR)), FOUR, 20).commands).toStrictEqual([]);
    const two = FOUR.slice(0, 2);
    expect(run(stateOf(two, learnedAll(two)), two, 5).commands).toStrictEqual([]);
    expect(run(stateOf(FOUR, learnedAll(FOUR), { quorum: true }), FOUR, 5).commands).toStrictEqual(
      [],
    );
    expect(run(stateOf(FOUR, learnedAll(FOUR, 1.3)), FOUR, 5).commands).toStrictEqual([]);
    // Blended keys (fewer than 9 samples) never qualify.
    const blended = new Map(FOUR.map((stat) => [stat.tradeIds[0] ?? '', { ewma: 1, samples: 8 }]));
    expect(noiseOf(stateOf(FOUR, blended))).toStrictEqual([]);

    const state = stateOf(FOUR, learnedAll(FOUR));
    const bought = run(state, FOUR, 5);
    expect(bought.commands[0]).toStrictEqual(searchOf(inputOf(FOUR), FOUR.slice(2)));
    expect(bought.result).toMatchObject({ kind: 'bought', rung: { total: 30 } });
    expect(state.active).toStrictEqual(FOUR.slice(2));
    expect(state.droppedMods).toStrictEqual([FOUR[0].text, FOUR[1].text]);
    expect(state.steps.map((step) => [step.kind, step.dropped])).toStrictEqual([
      ['drop', [FOUR[0].text, FOUR[1].text]],
    ]);
    expect(state.rungs).toStrictEqual([]);
  });
});
