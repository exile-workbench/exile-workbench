// @layer unit. S13 R26, AC44: a run with liquidity an empty view is the M1 run, step for step, on the fixed seed
// fast-check prints on failure.
import { LeagueIdSchema, type PriceRun } from '@exile-workbench/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { NinjaView } from '../ninja/types.ts';
import { arbMarket, arbStatSet, PROPERTY_SEED } from '../testing/arbitraries.ts';
import { drive } from '../testing/drive.ts';
import { inputOf, ratesOf, scriptedMarket, type Market } from '../testing/market.ts';
import type { Command, LiquidityView, PricingInput } from '../types.ts';
import { newRunState } from '../walk/state.ts';
import { priceWalk } from '../walk/walk.ts';

const NOW_MS = 1_789_732_800_000;
const RUN_ID = 'c'.repeat(32);

const ninjaView = (): NinjaView => ({
  kind: 'missing',
  league: LeagueIdSchema.parse('Standard'),
  reason: 'disabled',
  fill: 'idle',
  fillWaitMs: null,
  storeReason: null,
});

const walked = (
  input: PricingInput,
  market: Market,
  liquidity: { readonly liquidity?: LiquidityView },
): { readonly commands: readonly Command[]; readonly run: PriceRun | null } => {
  const state = newRunState(input, { tierTable: null, ...liquidity });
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
    ...liquidity,
  };
  const { commands, result } = drive(
    priceWalk(input, ctx),
    scriptedMarket(market.script, market.listings),
  );
  return { commands, run: result.ok ? result.value : null };
};

describe('empty view', () => {
  it('a ladder run with liquidity an empty map equals the run with no liquidity member step for step, every preview row is prior and no warning is added', () => {
    fc.assert(
      fc.property(arbStatSet({ minLength: 1 }), arbMarket(), (stats, market) => {
        const input = inputOf(stats);
        const m1 = walked(input, market, {});
        const empty = walked(input, market, { liquidity: new Map() });

        expect(empty.commands).toEqual(m1.commands);
        expect(empty.run).toEqual(m1.run);
        expect((empty.run?.dropOrderPreview ?? []).every((row) => row.source === 'prior')).toBe(
          true,
        );
        expect(
          (empty.run?.warnings ?? []).some((line) => line.startsWith('saved sales data')),
        ).toBe(false);
      }),
      { seed: PROPERTY_SEED, numRuns: 150 },
    );
  });
});
