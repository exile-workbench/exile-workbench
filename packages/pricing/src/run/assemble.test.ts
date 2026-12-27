// @layer unit. The assembled PriceRun: the identified state, a property over
// `finish` outputs (statuses, stale, thin, floor), the replay fields of the old pricer's `record-body.json`.
// lift-verified 2026-10-31 max-lines fires once without it (416 counted lines)
/* eslint-disable max-lines -- the assembled-run cases and droppedKey and sourceNames cases share one finish fixture set; a second file would copy it */
import {
  LeagueIdSchema,
  PriceRunSchema,
  QueryIdSchema,
  type PriceRun,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { PROPERTY_SEED } from '../testing/arbitraries.ts';
import { inputOf, listingOf, ratesOf, searchOf } from '../testing/market.ts';
import { loadRecordBody } from '../testing/old-pricer/record-body.ts';
import type { PricingInput, StatFilter } from '../types.ts';
import { modVectorOf, type HeldRung } from '../walk/anchor-take.ts';
import { softenMins } from '../walk/dial.ts';
import { finish } from '../walk/finish.ts';
import { newRunState, type RunState } from '../walk/state.ts';
import { tail, type Finished } from '../walk/tail.ts';
import { recordStep } from '../walk/tape.ts';
import { assembleRun } from './assemble.ts';
import { lowerRollsWarning, UNID_WARNING } from './warnings.ts';

const statOf = (tradeId: string | null, text: string, min: number | null): StatFilter => ({
  tradeIds: tradeId === null ? [] : [tradeId],
  text,
  statRef: '+#% to Fire Resistance',
  tag: 'explicit',
  roll: min === null ? null : { min, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
  option: null,
  sourceTiers: [null],
  hidden: false,
  disabled: false,
});

const FIRE = statOf('explicit.stat_fire', 'text of fire', 30);
const COLD = statOf('explicit.stat_cold', 'text of cold', 20);
const INPUT = inputOf([FIRE, COLD]);
const unidOf = (input: PricingInput): PricingInput => ({
  ...input,
  filters: { ...input.filters, unidentified: { value: true, disabled: false } },
});
// 01.01.2027 00:00 UTC.
const NOW_MS = 1_798_761_600_000;
const FRESH = '2027-01-01T00:00:00Z';
const OLD = '2026-12-01T00:00:00Z';
const RATES = ratesOf({ divine: 100, exalted: 0.5 });
const ME = 'Me#1';
const RUN_ID = '0123456789abcdef0123456789abcdef';
const ANCHOR_ID = QueryIdSchema.parse('qa');
const FINAL_ID = QueryIdSchema.parse('qf');

const heldOf = (over: {
  readonly input: PricingInput;
  readonly active: readonly StatFilter[];
  readonly page: readonly Trade2Listing[];
  readonly total: number;
}): HeldRung => ({
  after: 'relaxation',
  request: searchOf(over.input, over.active),
  queryId: FINAL_ID,
  ids: over.page.map((listing) => listing.id),
  total: over.total,
  stepIndex: 0,
});

/** A fresh run state whose tape holds the one search the held rung was bought on. */
const stateOf = (input: PricingInput, total: number): RunState => {
  const state = newRunState(input, { tierTable: null });
  recordStep(state, {
    kind: 'rung0',
    mods: input.stats.length,
    total,
    dropped: null,
    softened: null,
    factor: null,
    verdict: null,
  });
  return state;
};

/** The page is given here, not fetched, so its run sweeps no currency. */
const unswept = (state: RunState): RunState => ({
  ...state,
  policy: { ...state.policy, sweepCurrencies: [] },
});

/** The tail over a page the run already holds: 0 commands, then `finish`. */
const finishOver = (
  state: RunState,
  held: HeldRung | null,
  accountName: string | null,
): ReturnType<typeof finish> => {
  const ctx = {
    nowMs: NOW_MS,
    rates: RATES,
    ownAccounts: accountName === null ? [] : [accountName],
  };
  const step = tail(unswept(state), { ...ctx, held }).next();
  if (step.done !== true) {
    throw new Error('the tail fetched a page the run holds');
  }
  const finished: Exclude<Finished, { kind: 'fetch-failed' }> =
    step.value.kind === 'fetch-failed'
      ? { kind: 'no-market', rung: held, warnings: [] }
      : step.value;
  return finish(finished, state, ctx);
};

const freshPage = (count: number): Trade2Listing[] =>
  Array.from({ length: count }, (_, n) =>
    listingOf({
      id: `f${String(n)}`,
      amount: 10 + n,
      currency: 'chaos',
      indexed: FRESH,
      account: 'S#1',
    }),
  );

const assembled = (input: PricingInput): PriceRun => {
  const state = stateOf(input, 40);
  const page = freshPage(10);
  state.pages.set(FINAL_ID, page);
  const held = heldOf({ input, active: [FIRE, COLD], page, total: 40 });
  return assembleRun(finishOver(state, held, ME), {
    state,
    input,
    ctx: { rates: RATES, held },
    runId: RUN_ID,
  });
};

describe('assembleRun', () => {
  it('an unidentified input carries identified false, unidentified true and the unid warning, and an identified one carries identified true, no unidentified member and no unid warning', () => {
    const unid = assembled(unidOf(INPUT));
    expect(unid.identified).toBe(false);
    expect(unid.unidentified).toBe(true);
    expect(unid.warnings).toContain(UNID_WARNING);
    expect(PriceRunSchema.safeParse(unid).success).toBe(true);

    const identified = assembled(INPUT);
    expect(identified.identified).toBe(true);
    expect('unidentified' in identified).toBe(false);
    expect(identified.warnings).not.toContain(UNID_WARNING);
    expect(PriceRunSchema.safeParse(identified).success).toBe(true);
  });

  it('a run whose dial lowered a small whole roll warns that its price stands on lower rolls, one that lowered 30 to 25 does not', () => {
    const runAfter = (min: number): PriceRun => {
      const input = inputOf([statOf('explicit.stat_level', `+${String(min)} to Level`, min)]);
      const state = stateOf(input, 0);
      softenMins(state, { path: 'identity', factor: 0.85, step: 0 });
      const page = freshPage(10);
      state.pages.set(FINAL_ID, page);
      const held = heldOf({ input, active: state.active, page, total: 40 });
      const run = assembleRun(finishOver(state, held, ME), {
        state,
        input,
        ctx: { rates: RATES, held },
        runId: RUN_ID,
      });
      expect([run.status, run.soften?.factor]).toEqual(['ok', 0.85]);
      return run;
    };
    const lowered = runAfter(2);
    expect(lowered.lowerRolls).toEqual([{ text: '+2 to Level', min: 1 }]);
    expect(lowered.warnings).toContain(lowerRollsWarning([{ text: '+2 to Level', min: 1 }]));
    const harmless = runAfter(30);
    expect(harmless).not.toHaveProperty('lowerRolls');
    expect(harmless.warnings.filter((line) => line.includes('lower rolls'))).toEqual([]);
  });

  it("copies finish's headline and the run's tape: rung is the answering search's tape position, the drop order preview every key the prior", () => {
    const run = assembled(INPUT);
    expect(run.status).toBe('ok');
    expect(run.price).toStrictEqual({ amount: 11, currency: 'chaos' });
    expect(run.divine).toBe(0.11);
    expect(run.band?.low).toBe(11.8);
    expect(run.queryId).toBe(FINAL_ID);
    expect(run.rung).toBe(1);
    expect(run.rates).toStrictEqual({ divine: 100, exalted: 0.5 });
    expect(run.countOracle).toBeNull();
    expect(run.unimposedMods).toStrictEqual([]);
    expect(run.dropOrderPreview.map((row) => row.source)).toStrictEqual(['prior', 'prior']);
    expect(run.steps).toHaveLength(1);
    expect(run.listings).toHaveLength(10);
  });

  it("the run's countOracle is the state's observation, null when none was asked", () => {
    const asked = newRunState(INPUT, { tierTable: null });
    const observation = { guess: 'explicit.stat_fire', spent: 1, skipped: 'error: Invalid query' };
    asked.countOracle = observation;
    const runOver = (state: typeof asked) =>
      assembleRun(finishOver(state, null, ME), {
        state,
        input: INPUT,
        ctx: { rates: RATES, held: null },
        runId: RUN_ID,
      });
    expect(runOver(asked).countOracle).toStrictEqual(observation);
    expect(runOver(newRunState(INPUT, { tierTable: null })).countOracle).toBeNull();
  });

  it('a no-market run has queryId and rung null and comparables 0', () => {
    const state = newRunState(INPUT, { tierTable: null });
    const run = assembleRun(finishOver(state, null, ME), {
      state,
      input: INPUT,
      ctx: { rates: RATES, held: null },
      runId: RUN_ID,
    });
    expect(run.status).toBe('no-market');
    expect(run.queryId).toBeNull();
    expect(run.rung).toBeNull();
    expect(run.comparables).toBe(0);
    expect(run.warnings).toStrictEqual(['No market: nothing comparable is listed right now.']);
    expect(PriceRunSchema.safeParse(run).success).toBe(true);
  });

  // Every insufficient_data run names why; the line for a page under MIN_COMPARABLES.
  it('an insufficient_data run of fewer than MIN_COMPARABLES asks names the too-few line and parses as S1 PriceRun', () => {
    const state = stateOf(INPUT, 2);
    const page = freshPage(2);
    state.pages.set(FINAL_ID, page);
    const held = heldOf({ input: INPUT, active: [FIRE, COLD], page, total: 2 });
    const run = assembleRun(finishOver(state, held, ME), {
      state,
      input: INPUT,
      ctx: { rates: RATES, held },
      runId: RUN_ID,
    });
    expect(run.status).toBe('insufficient_data');
    expect(run.warnings).toStrictEqual([
      'too few similar items: 2 for sale, a price needs at least 5',
    ]);
    expect(PriceRunSchema.safeParse(run).error?.issues ?? []).toStrictEqual([]);
  });

  it('with liquidity null and liquidityError store.read every preview row is prior and the warnings hold saved sales data could not be read (store.read): which modifiers matter most is a general guess', () => {
    const state = newRunState(INPUT, { tierTable: null, liquidity: null });
    recordStep(state, {
      kind: 'rung0',
      mods: 2,
      total: 40,
      dropped: null,
      softened: null,
      factor: null,
      verdict: null,
    });
    const page = freshPage(10);
    state.pages.set(FINAL_ID, page);
    const held = heldOf({ input: INPUT, active: [FIRE, COLD], page, total: 40 });
    const run = assembleRun(finishOver(state, held, ME), {
      state,
      input: INPUT,
      ctx: { rates: RATES, held, liquidity: null, liquidityError: 'store.read' },
      runId: RUN_ID,
    });

    expect(run.dropOrderPreview.map((row) => row.source)).toStrictEqual(['prior', 'prior']);
    expect(run.warnings).toStrictEqual([
      'saved sales data could not be read (store.read): which modifiers matter most is a general guess',
    ]);
    expect(PriceRunSchema.safeParse(run).success).toBe(true);
  });
});

// --- the property over `finish` ---

/** One ask of `min..max`, mostly chaos, now and then own or in an orb with no rate. */
const arbAsk = (min: number, max: number) =>
  fc.record({
    amount: fc.integer({ min, max }),
    currency: fc.oneof(
      { arbitrary: fc.constant('chaos'), weight: 8 },
      { arbitrary: fc.constantFrom('exalted', 'mirror'), weight: 1 },
    ),
    fresh: fc.boolean(),
    own: fc.oneof(
      { arbitrary: fc.constant(false), weight: 5 },
      { arbitrary: fc.constant(true), weight: 1 },
    ),
  });

type ArbAsk = ReturnType<typeof arbAsk> extends fc.Arbitrary<infer T> ? T : never;

const pageOf = (prefix: string, asks: readonly ArbAsk[]): Trade2Listing[] =>
  asks.map((ask, n) =>
    listingOf({
      id: `${prefix}${String(n)}`,
      amount: ask.amount,
      currency: ask.currency,
      indexed: ask.fresh ? FRESH : OLD,
      account: ask.own ? ME : 'S#1',
    }),
  );

const arbScenario = fc.record({
  // A cheap relaxed page under a dear anchor page: the strict anchor applies, thin and over quorum.
  final: fc.array(arbAsk(1, 60), { maxLength: 12 }),
  stale: fc.boolean(),
  anchor: fc.option(fc.array(arbAsk(150, 500), { maxLength: 6 }), { nil: null }),
  floorMode: fc.boolean(),
  unidentified: fc.boolean(),
  fetchFailures: fc.integer({ min: 0, max: 2 }),
  tierFallback: fc.option(
    fc.constant('other players list 3 with these properties, not enough for a price'),
    {
      nil: null,
    },
  ),
  held: fc.boolean(),
});

type Scenario = typeof arbScenario extends fc.Arbitrary<infer T> ? T : never;

const runOf = (
  scenario: Scenario,
): { readonly run: PriceRun; readonly done: ReturnType<typeof finish> } => {
  const input = scenario.unidentified ? unidOf(INPUT) : INPUT;
  const state = stateOf(input, 40);
  state.fetchFailures = scenario.fetchFailures;
  state.tierFallback = scenario.tierFallback;
  let active = [FIRE, COLD];
  if (scenario.anchor !== null) {
    const rung0 = searchOf(input, [FIRE, COLD]);
    state.anchor = {
      text: rung0.text,
      body: rung0.body,
      queryId: ANCHOR_ID,
      modVector: modVectorOf([FIRE, COLD]),
      droppedCount: 0,
      loweredMins: false,
      total: scenario.anchor.length,
      rung: 0,
      failed: false,
    };
    state.pages.set(ANCHOR_ID, pageOf('a', scenario.anchor));
    state.active = [FIRE];
    state.droppedMods.push(COLD.text);
    active = [FIRE];
    if (scenario.floorMode) {
      state.floorMode = true;
      state.droppedIdentity.push(`${COLD.text} (enchant)`);
    }
  }
  // On a stale page every ask is older than the freshness window.
  const asks = scenario.stale
    ? scenario.final.map((ask) => ({ ...ask, fresh: false }))
    : scenario.final;
  const page = pageOf('f', asks);
  state.pages.set(FINAL_ID, page);
  const held =
    scenario.held && page.length > 0
      ? heldOf({ input, active, page, total: page.length * 3 })
      : null;
  const done = finishOver(state, held, ME);
  return {
    run: assembleRun(done, { state, input, ctx: { rates: RATES, held }, runId: RUN_ID }),
    done,
  };
};

describe('assembleRun properties', () => {
  it("any assembled run parses as S1's PriceRun, price and info are never both non-null, price is non-null iff status is ok, on basis band alone, at most band.low and one of the page's asks or band.low", () => {
    const seen = new Set<string>();
    let floors = 0;
    fc.assert(
      fc.property(arbScenario, (scenario) => {
        const { run, done } = runOf(scenario);
        seen.add(
          `${run.status}/${run.basis ?? 'none'}/${String(run.stale)}/${String(run.info !== null)}`,
        );
        floors += run.floor === null ? 0 : 1;
        const parsed = PriceRunSchema.safeParse(run);
        expect(parsed.error?.issues ?? []).toStrictEqual([]);
        expect(run.price !== null && run.info !== null).toBe(false);
        expect(run.price !== null).toBe(run.status === 'ok');
        expect(['ok', 'insufficient_data', 'no-market']).toContain(run.status);
        expect(run.price?.amount ?? null).toBe(done.price);
        expect(run.basis).toBe(run.price === null ? null : 'band');
        const low = run.band?.low ?? null;
        const offers = [low, ...[...run.listings, ...run.outliers].map((ask) => ask.chaos)];
        expect(offers).toContain(run.price?.amount ?? null);
        expect(run.price?.amount ?? 0).toBeLessThanOrEqual(low ?? 0);
      }),
      { seed: PROPERTY_SEED, numRuns: 400 },
    );
    // The generator reaches every status, a withheld band and a floor.
    const kinds = [...seen].join(' ');
    expect(kinds).toContain('ok/band/');
    expect(kinds).toContain('insufficient_data/none/true/true');
    expect(kinds).toContain('insufficient_data/none/false/true');
    expect(kinds).toContain('insufficient_data/none/false/false');
    expect(kinds).toContain('no-market/');
    expect(floors).toBeGreaterThan(0);
  });
});

// --- the replay fields ---

/** The members `RecordBodyFile` leaves untyped: the page the row priced and what the old pricer answered on it. */
const CaseExtras = z.looseObject({
  listings: z.array(
    z.looseObject({
      id: z.string(),
      priceAmount: z.number(),
      priceCurrency: z.string(),
      indexed: z.string(),
      accountStatus: z.string(),
    }),
  ),
  expected: z.looseObject({
    status: z.string(),
    totalMatching: z.number(),
    medianChaos: z.number().nullable(),
    listings: z.array(z.looseObject({ id: z.string(), online: z.boolean() })),
  }),
});

const SoftenSchema = z.strictObject({
  path: z.enum(['empty', 'thin', 'identity']),
  factor: z.number(),
  step: z.number(),
});

const PopulationSwapSchema = z.strictObject({ droppedText: z.string(), ratio: z.number() });

const ModVectorSchema = z.array(
  z.strictObject({ id: z.string().nullable(), text: z.string(), min: z.number().nullable() }),
);

type RecordedCase = ReturnType<typeof loadRecordBody>['cases'][number];

/** The walk state of the row's check (its identity, dial and swap rung) and its page, through tail, finish, assemble. */
const replayRunOf = (recorded: RecordedCase, extras: z.infer<typeof CaseExtras>): PriceRun => {
  const { expected, row } = recorded;
  const stats = ModVectorSchema.parse(expected.modVector).map((entry) =>
    statOf(entry.id, entry.text, entry.min),
  );
  const input: PricingInput = { ...inputOf(stats), league: LeagueIdSchema.parse(recorded.league) };
  const state = stateOf(input, recorded.searchTotal);
  state.droppedMods.push(...expected.droppedMods);
  state.loweredMins = expected.loweredMins;
  state.dial = expected.soften === null ? null : SoftenSchema.parse(expected.soften);
  if (expected.populationSwap !== null) {
    // A rung that multiplied the market by the row's ratio: 2 -> 2 * ratio.
    const swap = PopulationSwapSchema.parse(expected.populationSwap);
    const totals = { totalBefore: 2, totalAfter: 2 * swap.ratio };
    state.rungs.push({ droppedId: 'explicit.dropped', droppedText: swap.droppedText, ...totals });
  }
  const page = extras.listings.map((listing) => {
    const base = listingOf({
      id: listing.id,
      amount: listing.priceAmount,
      currency: listing.priceCurrency,
      indexed: listing.indexed,
    });
    const online = listing.accountStatus === 'online' ? { league: recorded.league } : null;
    return { ...base, listing: { ...base.listing, account: { name: 'S#1', online } } };
  });
  state.pages.set(FINAL_ID, page);
  const held: HeldRung = {
    ...heldOf({ input, active: stats, page, total: recorded.searchTotal }),
    request: { ...searchOf(input, stats), text: row.queryBody },
  };
  const rates = ratesOf({ divine: recorded.divineChaos ?? 180, exalted: 1 });
  const ctx = { nowMs: recorded.nowMs, rates, ownAccounts: [] };
  const step = tail(unswept(state), { ...ctx, held }).next();
  if (step.done !== true || step.value.kind !== 'priced') {
    throw new Error(`${recorded.name}: the tail did not price the held page`);
  }
  const done = finish(step.value, state, ctx);
  return assembleRun(done, { state, input, ctx: { rates, held }, runId: RUN_ID });
};

describe('replay fields', () => {
  it("every field of record-body.json's row exists on the assembled run with the same meaning and S1's PriceRun schema accepts the run", () => {
    const file = loadRecordBody();
    expect(file.cases).toHaveLength(13);
    let parsedRuns = 0;
    for (const recorded of file.cases) {
      const extras = CaseExtras.parse(recorded);
      const { expected, row } = recorded;
      const run = replayRunOf(recorded, extras);

      // The row's replay fields, by name, on the run.
      expect(run.queryBody, recorded.name).toBe(row.queryBody);
      expect(run.modVector, recorded.name).toStrictEqual(expected.modVector);
      expect(run.populationSwap, recorded.name).toStrictEqual(expected.populationSwap);
      expect(run.droppedMods, recorded.name).toStrictEqual(expected.droppedMods);
      expect(run.loweredMins, recorded.name).toBe(expected.loweredMins);
      expect(run.soften, recorded.name).toStrictEqual(expected.soften);
      // A run imposes every mod it sends, so `unimposedMods` is []; the row's list fits the same member.
      expect(run.unimposedMods, recorded.name).toStrictEqual([]);
      const withRowUnimposed = { ...run, unimposedMods: expected.unimposed };
      // The rest of the old record the run carries under the same names.
      expect(run.league, recorded.name).toBe(recorded.league);
      expect(run.status, recorded.name).toBe(extras.expected.status);
      expect(run.totalMatching, recorded.name).toBe(extras.expected.totalMatching);
      expect(run.medianChaos, recorded.name).toBe(extras.expected.medianChaos);
      expect(
        run.listings.map(({ id, online }) => ({ id, online })),
        recorded.name,
      ).toStrictEqual(extras.expected.listings.map(({ id, online }) => ({ id, online })));
      parsedRuns += 1;
      expect(PriceRunSchema.safeParse(run).error?.issues ?? [], recorded.name).toStrictEqual([]);
      expect(PriceRunSchema.safeParse(withRowUnimposed).success, recorded.name).toBe(true);
    }
    expect(parsedRuns).toBe(13);
  });
});
