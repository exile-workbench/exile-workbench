// @layer unit. S23 AC13 (R19), S30 R3 (S23 AC17 inverted, D-S30P-5): a PoE1 walk refuses no-rates without divine at 0
// searches and runs with divine and no exalted; with a learned view it ranks by it and asks the count oracle, and its run
// still carries the rungs.
import { LeagueIdSchema, type Trade2Listing } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type { NinjaView } from '../ninja/types.ts';
import { buildQuery } from '../query/build-query.ts';
import { drive } from '../testing/drive.ts';
import { inputOf, listingOf, ratesOf, scriptedMarket } from '../testing/market.ts';
import type { LiquidityView, PricingInput, RunContext, StatFilter } from '../types.ts';
import { newRunState } from '../walk/state.ts';
import { priceWalk } from '../walk/walk.ts';

const NOW_MS = 1_789_732_800_000;
const FRESH = new Date(NOW_MS).toISOString();

const statOf = (tradeId: string, statRef: string, min: number): StatFilter => ({
  tradeIds: [tradeId],
  text: `text of ${tradeId}`,
  statRef,
  tag: 'explicit',
  roll: { min, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
  option: null,
  sourceTiers: [null],
  hidden: false,
  disabled: false,
});

const STATS: readonly StatFilter[] = [
  statOf('explicit.stat_life', '+# to maximum Life', 60),
  statOf('explicit.stat_chaos', '+#% to Chaos Resistance', 20),
  statOf('explicit.stat_fire', '+#% to Fire Resistance', 30),
  statOf('explicit.stat_mana', '+# to maximum Mana', 40),
  statOf('explicit.stat_armour', '+# to Armour', 100),
] as const;

const LISTINGS: readonly Trade2Listing[] = Array.from({ length: 20 }, (_, n) =>
  listingOf({
    id: `l${String(n)}`,
    amount: 100 + n,
    currency: 'chaos',
    indexed: FRESH,
    account: 'Seller#2',
  }),
);

const ninjaView = (): NinjaView => ({
  kind: 'missing',
  league: LeagueIdSchema.parse('Mercenaries'),
  reason: 'disabled',
  fill: 'idle',
  fillWaitMs: null,
  storeReason: null,
});

/** The synthetic port: S4's body builder stands in for APT's (game-data's) in a pricing unit test. */
const poe1Request: NonNullable<RunContext['poe1Request']> = (input, active) =>
  buildQuery(input, active);

const poe1Input = (): PricingInput => ({
  ...inputOf(STATS),
  game: 'poe1',
  league: LeagueIdSchema.parse('Mercenaries'),
});

const walked = (
  input: PricingInput,
  rates: Readonly<Record<string, number>>,
  liquidity?: LiquidityView,
) => {
  const learned = liquidity === undefined ? {} : { liquidity };
  const ctx = {
    ...learned,
    rates: ratesOf(rates),
    ninja: ninjaView(),
    rng: (): string => 'a'.repeat(32),
    tierTable: null,
    ownAccounts: ['Me#1'],
    nowMs: NOW_MS,
    storeWritable: true,
    poe1Request,
    runId: 'a'.repeat(32),
    state: newRunState(input, { tierTable: null, poe1Request, ...learned }),
    gateMs: (): number => 1000,
  };
  return drive(priceWalk(input, ctx), scriptedMarket([0, 0, 0, 3, 12], LISTINGS));
};

describe('PoE1 run rates', () => {
  it('rates without divine refuse no-rates naming divine with 0 searches', () => {
    const { commands, result } = walked(poe1Input(), { exalted: 2 });
    expect(commands).toEqual([]);
    expect(result.ok ? null : [result.error.kind, result.error.error.includes('divine')]).toEqual([
      'no-rates',
      true,
    ]);
  });

  it('divine without exalted runs and records no exalted rate', () => {
    const { commands, result } = walked(poe1Input(), { divine: 200 });
    expect(commands.length).toBeGreaterThan(0);
    expect(
      result.ok ? [result.value.game, result.value.status, result.value.rates] : result.error.error,
    ).toEqual(['poe1', 'ok', { divine: 200 }]);
  });
});

describe('PoE1 run learning', () => {
  it('a learned view in the context ranks the drops and the run asks the oracle, and the stored run carries its rungs', () => {
    const learned: LiquidityView = new Map([['explicit.stat_chaos', { ewma: 9, samples: 50 }]]);
    const poe1 = walked(poe1Input(), { divine: 200 }, learned);
    const bare = walked(poe1Input(), { divine: 200 });
    const poe2 = walked(inputOf(STATS), { divine: 200, exalted: 2 }, learned);
    const answerOf = ({ result }: ReturnType<typeof walked>) => {
      if (!result.ok) {
        throw new Error(result.error.error);
      }
      const { countOracle, rungs, dropOrderPreview } = result.value;
      const ranked = dropOrderPreview.map((entry) => [entry.text, entry.source]);
      return { countOracle, rungs, ranked };
    };
    // The oracle's decision is reached (its guess named) and its searches' budget is spent on this market.
    expect(answerOf(poe1)).toEqual({
      countOracle: { guess: 'explicit.stat_life', spent: 0, skipped: 'budget' },
      rungs: [
        {
          droppedId: 'explicit.stat_life',
          droppedText: 'text of explicit.stat_life',
          totalBefore: 3,
          totalAfter: 12,
        },
      ],
      ranked: [
        ['text of explicit.stat_fire', 'prior'],
        ['text of explicit.stat_chaos', 'learned'],
        ['text of explicit.stat_life', 'prior'],
        ['text of explicit.stat_mana', 'prior'],
        ['text of explicit.stat_armour', 'prior'],
      ],
    });
    // The controls: PoE2 learns the same on the same market, and a run with no view ranks by the priors alone.
    expect(answerOf(poe2)).toEqual(answerOf(poe1));
    expect(answerOf(bare).ranked.slice(0, 2)).toEqual([
      ['text of explicit.stat_chaos', 'prior'],
      ['text of explicit.stat_fire', 'prior'],
    ]);
  });
});
