// @layer unit. run-ring passes as a PriceRun, its nullable members pass null, and each mutation row fails at its path.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { priceRunCases, RUN_RING } from '../../fixtures/price-run.cases.ts';
import { runCase } from '../../fixtures/mutate.ts';
import { parseJsonText } from '../json.ts';
import { parsePriceRun, PriceRungSchema, PriceRunSchema } from './run.ts';
import { PRICE_RUN_VERSION } from './version.ts';

const ringRun = (): Record<string, unknown> => {
  const parsed = parseJsonText(readFixture(RUN_RING));
  if (!parsed.ok || typeof parsed.value !== 'object' || parsed.value === null) {
    throw new Error(`${RUN_RING} is not a JSON object`);
  }
  return { ...parsed.value };
};

const issuePaths = (value: unknown): string[] => {
  const parsed = parsePriceRun(value);
  return parsed.ok ? [] : parsed.error.issues.map((issue) => issue.path.join('.'));
};

describe('PriceRun', () => {
  it('a PoE1 run with no rates.exalted parses, a stored PoE1 run with exalted 1 still parses, and a PoE2 run with no rates.exalted refuses at rates.exalted', () => {
    const ring = ringRun();
    const { divine } = z.object({ divine: z.number() }).parse(ring['rates']);

    const poe1 = issuePaths({ ...ring, game: 'poe1', rates: { divine } });
    const storedPoe1 = issuePaths({ ...ring, game: 'poe1', rates: { divine, exalted: 1 } });
    const poe2 = issuePaths({ ...ring, game: 'poe2', rates: { divine } });

    expect([poe1, storedPoe1, poe2]).toEqual([[], [], ['rates.exalted']]);
  });

  it('PriceRungSchema parses every rung of the committed PriceRun cases and refuses a rung with a missing total or an unknown member, and the PriceRun snapshot and PRICE_RUN_VERSION are unchanged', () => {
    const rungs = ringRun()['rungs'];
    expect(Array.isArray(rungs) && rungs.length > 0).toBe(true);
    const all = Array.isArray(rungs) ? rungs : [];
    expect(all.map((rung) => PriceRungSchema.safeParse(rung).success)).toEqual(all.map(() => true));
    const first = z.record(z.string(), z.unknown()).parse(all[0] ?? {});
    const noTotal = Object.fromEntries(
      Object.entries(first).filter(([key]) => key !== 'totalAfter'),
    );
    expect(PriceRungSchema.safeParse(noTotal).success).toBe(false);
    expect(PriceRungSchema.safeParse({ ...first, extra: 1 }).success).toBe(false);
    expect(PriceRungSchema.safeParse({ ...first, droppedKey: 'nt:Foo#T2' }).success).toBe(true);
    // The rung schema is the one PriceRun already holds: no member moves, so no version bump.
    expect(PRICE_RUN_VERSION).toBe(1);
  });

  it("a stored M1 run with countOracle null, an exchange run with { skipped: 'exchange' }, a skip { guess, spent: 0, skipped: 'budget' } and a vote with named null and no basis or agreed all parse, a step row with oracle { fill 3, named null } and a drop row with byOracle true parse, byOracle false refuses, and PRICE_RUN_VERSION is unchanged", () => {
    const run = ringRun();
    const vote = {
      guess: 'explicit.stat_1',
      spent: 1,
      total: 12,
      page: 10,
      votes: { 'explicit.stat_2': 3, 'explicit.stat_1': 1 },
      basis: 'exactly-one-missing',
      abstained: 6,
      named: 'explicit.stat_2',
      agreed: false,
    };
    const unnamed = {
      guess: vote.guess,
      spent: 1,
      total: 0,
      page: 0,
      votes: {},
      abstained: 0,
      named: null,
    };
    for (const countOracle of [
      null,
      { skipped: 'exchange' },
      { guess: 'explicit.stat_1', spent: 0, skipped: 'budget' },
      vote,
      unnamed,
    ]) {
      expect(issuePaths({ ...run, countOracle }), JSON.stringify(countOracle)).toEqual([]);
    }
    expect(issuePaths({ ...run, countOracle: { ...vote, extra: 1 } })).not.toEqual([]);
    expect(issuePaths({ ...run, countOracle: { ...vote, basis: 'most-missing' } })).not.toEqual([]);

    const steps = z.array(z.record(z.string(), z.unknown())).parse(run['steps']);
    const [first] = steps;
    if (first === undefined) {
      throw new Error(`${RUN_RING} holds no step`);
    }
    const oracleRow = { ...first, kind: 'oracle', oracle: { fill: 3, named: null } };
    const dropRow = { ...first, kind: 'drop', byOracle: true };
    expect(issuePaths({ ...run, steps: [oracleRow, dropRow] })).toEqual([]);
    expect(issuePaths({ ...run, steps: [{ ...first, byOracle: false }] })).not.toEqual([]);
    expect(
      issuePaths({ ...run, steps: [{ ...first, oracle: { fill: -1, named: null } }] }),
    ).not.toEqual([]);
    // A sweep's row names its one currency, and 10 identity searches and 2 sweeps are the largest spend.
    const sweepRow = { ...first, kind: 'currency-sweep', currency: 'exalted' };
    expect(
      issuePaths({ ...run, steps: [first, sweepRow], spend: { searches: 14, fetches: 12 } }),
    ).toEqual([]);
    expect(issuePaths({ ...run, spend: { searches: 15, fetches: 12 } })).not.toEqual([]);
    expect(issuePaths({ ...run, steps: [{ ...first, currency: '' }] })).not.toEqual([]);
    // A widening: the stored rows still parse, so no version bump.
    expect(PRICE_RUN_VERSION).toBe(1);
  });
});

describe('price run', () => {
  it('run-ring passes and also with queryBody, countOracle and medianChaos null, and deleting a replay-identity member or runId, a 31-character runId, a step index 0 or v 2 each fail at that path', () => {
    expect(issuePaths(ringRun())).toEqual([]);
    expect(
      issuePaths({ ...ringRun(), queryBody: null, countOracle: null, medianChaos: null }),
    ).toEqual([]);
    const rows = priceRunCases.filter((c) => c.name === 'PriceRun').flatMap(runCase);
    expect(rows.filter((row) => !row.passed)).toEqual([]);
    expect(rows.map((row) => row.label)).toEqual([
      'run-ring',
      'delete queryBody',
      'delete modVector',
      'delete droppedMods',
      'delete loweredMins',
      'delete soften',
      'delete relaxedIdentity',
      'delete unimposedMods',
      'delete populationSwap',
      'delete runId',
      'runId of 31 hex characters',
      'step index 0',
      'v 2',
    ]);
  });

  it('run-ring carries version 1 and every R12 member', () => {
    expect(PRICE_RUN_VERSION).toBe(1);
    // The 45 required members (the strict schema refuses any other), none of the four optional ones.
    expect(Object.keys(ringRun())).toHaveLength(45);
    expect(parsePriceRun(ringRun()).ok).toBe(true);
  });

  it('a full identity floor passes, an inverted info band and an unknown member fail at their paths', () => {
    const floor = {
      low: 0.5,
      high: 0.7,
      droppedIdentity: ['+#% to Cold Resistance'],
      presenceOnly: true,
      subsets: [
        { dropped: '+#% to Cold Resistance', total: 9, comparables: 4, low: null, failed: true },
      ],
      asks: [{ chaos: 0.5, amount: 40, currency: 'exalted', indexed: '2026-10-25T10:00:00Z' }],
    };
    expect(issuePaths({ ...ringRun(), floor })).toEqual([]);
    expect(issuePaths({ ...ringRun(), info: { low: 2, high: 1, reason: 'r' } })).toEqual(['info']);
    expect(issuePaths({ ...ringRun(), extra: 1 })).toEqual(['extra']);
    const anchor = PriceRunSchema.parse(ringRun()).strictAnchor;
    expect(issuePaths({ ...ringRun(), strictAnchor: { ...anchor, rung: -1 } })).toEqual([]);
    expect(issuePaths({ ...ringRun(), strictAnchor: { ...anchor, rung: -2 } })).toEqual([
      'strictAnchor.rung',
    ]);
  });

  it('a thin anchor info (D-173) carries its identical asks in amount, currency and chaos; an empty or unpriced ask list fails at info.asks', () => {
    const asks = [
      { chaos: 0.56, amount: 40, currency: 'exalted' },
      { chaos: 0.62, amount: 44, currency: 'exalted' },
    ];
    const info = { low: 0.12, high: 0.15, reason: 'r', asks };
    expect(issuePaths({ ...ringRun(), info })).toEqual([]);
    expect(issuePaths({ ...ringRun(), info: { ...info, asks: [] } })).toEqual(['info.asks']);
    expect(issuePaths({ ...ringRun(), info: { ...info, asks: [{ amount: 40 }] } })).toEqual([
      'info.asks.0.chaos',
      'info.asks.0.currency',
    ]);
  });

  it('the shared status rules apply to a run: ok without a price, a headline over band.low, thin off exchange, and a PoE2 headline under or at band.low passes', () => {
    expect(issuePaths({ ...ringRun(), price: null })).toEqual(['price']);
    expect(issuePaths({ ...ringRun(), price: { amount: 0.6, currency: 'chaos' } })).toEqual([
      'price.amount',
    ]);
    const under = { ...ringRun(), price: { amount: 0.5, currency: 'chaos' } };
    expect(issuePaths({ ...under, basis: 'band' })).toEqual([]);
    expect(issuePaths({ ...under, basis: 'anchor' })).toEqual(['price.amount']);
    expect(issuePaths(ringRun())).toEqual([]);
    expect(issuePaths({ ...ringRun(), thin: true })).toEqual(['thin']);
    expect(
      issuePaths({
        ...ringRun(),
        status: 'no-market',
        price: null,
        divine: null,
        basis: null,
        band: null,
        queryId: null,
        rung: null,
        comparables: 0,
        warnings: ['No market'],
      }),
    ).toEqual([]);
  });
});
