// @layer unit. S4 R5, R10, R11, R14, R20 (AC8, AC14, AC15, AC18): properties of `priceWalk` over arbitrary stat
// sets and scripted markets, on the fixed seed fast-check prints on failure.
import { LeagueIdSchema, type PriceRun } from '@exile-workbench/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { NinjaView } from '../ninja/types.ts';
import { isIdentity } from '../rank/is-identity.ts';
import { arbMarket, arbStatSet, PROPERTY_SEED } from '../testing/arbitraries.ts';
import { drive } from '../testing/drive.ts';
import { inputOf, ratesOf, scriptedMarket, type Market } from '../testing/market.ts';
import type { Command, PricingInput, StatFilter } from '../types.ts';
import { newRunState, type RunState } from './state.ts';
import { priceWalk } from './walk.ts';

const NOW_MS = 1_789_732_800_000;
const RUN_ID = 'b'.repeat(32);
const NUM_RUNS = 300;

const ninjaView = (): NinjaView => ({
  kind: 'missing',
  league: LeagueIdSchema.parse('Standard'),
  reason: 'disabled',
  fill: 'idle',
  fillWaitMs: null,
  storeReason: null,
});

/** One walk of `input` over `market`: its commands, its result and the run state it left. */
const walked = (
  input: PricingInput,
  market: Market,
): {
  readonly commands: readonly Command[];
  readonly run: PriceRun | null;
  readonly state: RunState;
} => {
  const state = newRunState(input, { tierTable: null });
  const ctx = {
    rates: ratesOf({ divine: 200, exalted: 2 }),
    ninja: ninjaView(),
    rng: (): string => {
      throw new Error('the walk draws no run id');
    },
    tierTable: null,
    ownAccounts: ['Me#1'],
    nowMs: NOW_MS,
    storeWritable: true,
    runId: RUN_ID,
    state,
    gateMs: (): number => 1000,
  };
  const { commands, result } = drive(
    priceWalk(input, ctx),
    scriptedMarket(market.script, market.listings),
  );
  return { commands, run: result.ok ? result.value : null, state };
};

/**
 * `arbMarket`, half of the time with every total taken mod 13: a total drawn from 0..10000 is rarely 0 or thin, and
 * the dial, the drop loop and the floor only run on 0 and thin markets.
 */
const arbWalkMarket = (): fc.Arbitrary<Market> =>
  fc.oneof(
    arbMarket(),
    arbMarket().map((market) => ({
      ...market,
      script: market.script.map((entry) => (typeof entry === 'number' ? entry % 13 : entry)),
    })),
  );

const searchesOf = (commands: readonly Command[]): Extract<Command, { kind: 'search' }>[] =>
  commands.filter((command) => command.kind === 'search');

/** The rungs' searches and the currency sweeps' (R48), which have their own allowance. */
const splitOf = (
  commands: readonly Command[],
): { readonly rungs: number; readonly sweeps: number } => {
  const searches = searchesOf(commands);
  const sweeps = searches.filter((search) => search.sweep === true).length;
  return { rungs: searches.length - sweeps, sweeps };
};

/** Any input the walk reads: a ladder or exact run, identified or not, the unidentified filter's `disabled` drawn. */
const arbInput = (disabled: fc.Arbitrary<boolean>): fc.Arbitrary<PricingInput> =>
  fc
    .record({
      stats: arbStatSet({ minLength: 1 }),
      mode: fc.constantFrom('ladder', 'exact'),
      unidentified: fc.record({ value: fc.boolean(), disabled }),
    })
    .map(({ stats, mode, unidentified }) => {
      const input = inputOf(stats);
      return { ...input, mode, filters: { ...input.filters, unidentified } };
    });

/** A stat whose bounds neither the dial nor an identity relax can move: min 0 without a max, or option-only. */
const unmovable = (stat: StatFilter, n: number): StatFilter => {
  if (stat.tag !== 'property' && stat.option !== null && n % 2 === 0) {
    return { ...stat, roll: null };
  }
  const roll = stat.roll ?? { min: 0, max: null, dp: false, tradeInvert: false, goodness: null };
  return { ...stat, roll: { ...roll, min: 0, max: null }, option: null };
};

/** AC8: every search of the walk of `input` carries `identified.option` as `String(!unidentified.value)`. */
const identifiedProperty = (inputs: fc.Arbitrary<PricingInput>) =>
  fc.property(inputs, arbWalkMarket(), (input, market) => {
    const want = String(!input.filters.unidentified.value);
    for (const search of searchesOf(walked(input, market).commands)) {
      expect(search.body).toMatchObject({
        query: { filters: { misc_filters: { filters: { identified: { option: want } } } } },
      });
    }
  });

describe('priceWalk properties', () => {
  it('every yielded search carries identified.option equal to String(!filters.unidentified.value)', () => {
    fc.assert(identifiedProperty(arbInput(fc.boolean())), {
      seed: PROPERTY_SEED,
      numRuns: NUM_RUNS,
    });
  });

  it('with the unidentified filter on, every yielded search carries identified.option equal to String(!filters.unidentified.value)', () => {
    fc.assert(identifiedProperty(arbInput(fc.constant(false))), {
      seed: PROPERTY_SEED,
      numRuns: NUM_RUNS,
    });
  });

  it('no drop rung leaves fewer than 2 active stats and no identity stat is dropped outside floor mode', () => {
    fc.assert(
      fc.property(arbStatSet({ minLength: 1 }), arbWalkMarket(), (stats, market) => {
        const identityTexts = new Set(stats.filter((stat) => isIdentity(stat)).map((s) => s.text));
        const { state } = walked(inputOf(stats), market);
        for (const step of state.steps) {
          if (step.kind === 'drop' || step.kind === 'floor-subset') {
            expect(step.mods).toBeGreaterThanOrEqual(2);
          }
          if (step.kind === 'drop') {
            expect((step.dropped ?? []).filter((text) => identityTexts.has(text))).toEqual([]);
          }
        }
      }),
      { seed: PROPERTY_SEED, numRuns: NUM_RUNS },
    );
  });

  it('an input with a non-identity stat and no identity stat sends at most 5 searches and any input at most 10, with at most 2 currency sweeps more', () => {
    const noIdentity = arbStatSet({ minLength: 1 }).filter(
      (stats) => stats.every((stat) => !isIdentity(stat)) && stats.some((stat) => !stat.disabled),
    );
    fc.assert(
      fc.property(noIdentity, arbWalkMarket(), (stats, market) => {
        const { rungs, sweeps } = splitOf(walked(inputOf(stats), market).commands);
        expect(rungs).toBeLessThanOrEqual(5);
        expect(sweeps).toBeLessThanOrEqual(2);
      }),
      { seed: PROPERTY_SEED, numRuns: NUM_RUNS },
    );
    fc.assert(
      fc.property(arbInput(fc.boolean()), arbWalkMarket(), (input, market) => {
        const { rungs, sweeps } = splitOf(walked(input, market).commands);
        expect(rungs).toBeLessThanOrEqual(10);
        expect(sweeps).toBeLessThanOrEqual(2);
      }),
      { seed: PROPERTY_SEED, numRuns: NUM_RUNS },
    );
  });

  it('an input of held rolls sends at most one search more than those bounds, its currency sweeps apart', () => {
    const held = arbStatSet({ minLength: 1 }).map((stats) =>
      stats.map((stat) =>
        stat.roll?.min === null || stat.roll?.min === undefined
          ? stat
          : { ...stat, roll: { ...stat.roll, looseMin: stat.roll.min - 1 } },
      ),
    );
    fc.assert(
      fc.property(held, arbWalkMarket(), (stats, market) => {
        const { rungs, sweeps } = splitOf(walked(inputOf(stats), market).commands);
        const droppable =
          stats.every((stat) => !isIdentity(stat)) && stats.some((s) => !s.disabled);
        expect(rungs).toBeLessThanOrEqual(droppable ? 6 : 11);
        expect(sweeps).toBeLessThanOrEqual(2);
      }),
      { seed: PROPERTY_SEED, numRuns: NUM_RUNS },
    );
  });

  it('stats the dial cannot move leave no soften or identity-roll row with an empty moved list, the bought searches equal the distinct body texts and loweredMins is true only if a row moved a bound', () => {
    const fixed = arbStatSet({ minLength: 1 }).map((stats) => stats.map(unmovable));
    fc.assert(
      fc.property(fixed, arbWalkMarket(), (stats, market) => {
        const { commands, run, state } = walked(inputOf(stats), market);
        const rows = state.steps.filter(
          (step) => step.kind === 'soften' || step.kind === 'identity-roll',
        );
        for (const row of rows) {
          expect(row.softened ?? []).not.toEqual([]);
        }
        const texts = searchesOf(commands).map((search) => search.text);
        // R48: a sweep the bank refused was never sent (the market's one error is a refusal), so it is no spend.
        const unsent = state.steps.filter(
          (step) => step.kind === 'currency-sweep' && step.verdict === 'failed',
        ).length;
        expect(state.spend.searches).toBe(texts.length - unsent);
        expect(new Set(texts).size).toBe(texts.length);
        const moved = rows.some((row) => (row.softened ?? []).length > 0);
        if (!moved) {
          expect(state.loweredMins).toBe(false);
          expect(run?.loweredMins ?? false).toBe(false);
        }
      }),
      { seed: PROPERTY_SEED, numRuns: NUM_RUNS },
    );
  });
});
