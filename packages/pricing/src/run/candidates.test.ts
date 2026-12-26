// @layer unit. S4 Task 23 (X47, S6 R22): the candidates run of an unidentified unique on a shared base.
import { LeagueIdSchema, PriceRunSchema, type PriceRun } from '@exile-workbench/contracts';
import { describe, expect, it, vi } from 'vitest';
import { poe1Policy } from '../policy/poe1.ts';
import { ratesOf } from '../testing/market.ts';
import type { PricingRefusal } from '../types.ts';
import { candidatesRun } from './candidates.ts';

const RUN_ID = '0123456789abcdef0123456789abcdef';
const LEAGUE = LeagueIdSchema.parse('Forbidden Rites');
const RATES = ratesOf({ divine: 10.5, exalted: 0.25 });
const NAMES = ['Headhunter', 'Mageblood'] as const;
const INPUT = { base: 'Heavy Belt', names: NAMES, rates: RATES, league: LEAGUE } as const;
const NOTHING_SPENT = {
  retryAfterMs: null,
  spend: { searches: 0, fetches: 0 },
  steps: [],
} as const;

type Ran = ReturnType<typeof candidatesRun>;

const runOf = (ran: Ran): PriceRun => {
  if (!ran.ok) {
    throw new Error(`the candidates run refused: ${ran.error.kind}`);
  }
  return ran.value;
};

const refusalOf = (ran: Ran): PricingRefusal => {
  if (ran.ok) {
    throw new Error('the candidates run priced, a refusal was expected');
  }
  return ran.error;
};

describe('candidatesRun', () => {
  it('is a no-market run with basis null, uniqueCandidates equal to names, the old warning, spend 0 and no command', () => {
    const rng = vi.fn(() => RUN_ID);
    const run = runOf(candidatesRun(INPUT, { rng }));
    expect(PriceRunSchema.parse(run)).toEqual(run);
    expect(rng).toHaveBeenCalledOnce();
    expect(run).toMatchObject({
      runId: RUN_ID,
      league: LEAGUE,
      status: 'no-market',
      price: null,
      basis: null,
      band: null,
      comparables: 0,
      uniqueCandidates: NAMES,
      warnings: [
        'unidentified unique, not priced: several uniques roll on the base Heavy Belt: Headhunter, Mageblood',
      ],
      rates: { divine: 10.5, exalted: 0.25 },
      ratesFrom: RATES.from,
      spend: { searches: 0, fetches: 0 },
      queryBody: null,
      queryId: null,
      steps: [],
      rungs: [],
      countOracle: null,
    });
  });

  it('refuses no-rates naming each missing, zero or negative rate, and no-league on a null league, with 0 spend and no run id drawn', () => {
    const rng = vi.fn(() => RUN_ID);
    const noDivine = refusalOf(
      candidatesRun({ ...INPUT, rates: ratesOf({ exalted: 0.25 }) }, { rng }),
    );
    expect(noDivine).toMatchObject({ kind: 'no-rates', ...NOTHING_SPENT });
    expect(noDivine.error).toContain('(divine)');
    const badRates = refusalOf(
      candidatesRun({ ...INPUT, rates: ratesOf({ divine: 0, exalted: -1 }) }, { rng }),
    );
    expect(badRates).toMatchObject({ kind: 'no-rates', ...NOTHING_SPENT });
    expect(badRates.error).toContain('(divine, exalted)');
    expect(refusalOf(candidatesRun({ ...INPUT, league: null }, { rng }))).toStrictEqual({
      kind: 'no-league',
      error: 'no poe2 league is set',
      ...NOTHING_SPENT,
    });
    expect(rng).not.toHaveBeenCalled();
  });

  it('the PoE1 policy prices on the divine rate alone with no exalted rate recorded, game poe1, and refuses worded for PoE1', () => {
    const rng = vi.fn(() => RUN_ID);
    const divineOnly = { ...INPUT, rates: ratesOf({ divine: 180 }) };

    const run = runOf(candidatesRun(divineOnly, { rng }, poe1Policy));
    const noDivine = refusalOf(
      candidatesRun({ ...INPUT, rates: ratesOf({ exalted: 0.25 }) }, { rng }, poe1Policy),
    );
    const noLeague = refusalOf(candidatesRun({ ...divineOnly, league: null }, { rng }, poe1Policy));

    expect(PriceRunSchema.parse(run)).toEqual(run);
    expect(run).toMatchObject({
      game: 'poe1',
      status: 'no-market',
      uniqueCandidates: NAMES,
    });
    expect(run.rates).toEqual({ divine: 180 });
    expect(noDivine).toMatchObject({
      kind: 'no-rates',
      error: 'no fresh poe1 rates (divine): the run has no positive rate for them',
      ...NOTHING_SPENT,
    });
    expect(noLeague.error).toBe('no poe1 league is set');
  });
});
