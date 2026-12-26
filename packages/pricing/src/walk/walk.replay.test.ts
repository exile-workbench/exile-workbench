// @layer unit. S4 AC46 (R11-R24, R31-R33): the game-neutral synthetic cases of the old `full-ladder.json` replay their
// ordered market script against a PoE2 stat set of the same shape (`testing/poe2-statset.ts`), and every number that
// does not depend on the stat text equals the old run's. The archived PoE1 cases (`Allflame`) are not replayed (M3).
// lift-verified 2026-10-31 max-lines fires once without it (434 counted lines)
/* eslint-disable max-lines -- S4's replay and S13's oracle cases share one case market and replay driver; a second file would copy them */
import {
  CurrencyIdSchema,
  LeagueIdSchema,
  ListingIdSchema,
  parseJsonText,
  QueryIdSchema,
  type ListingId,
  type PriceRun,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { applyAnchor } from '../band/anchor.ts';
import { FETCH_LIMIT, SUBSET_PAGE } from '../constants.ts';
import type { NinjaView } from '../ninja/types.ts';
import { drive } from '../testing/drive.ts';
import { inputOf, listingOf, ratesOf } from '../testing/market.ts';
import { loadFullLadder } from '../testing/old-pricer/full-ladder.ts';
import { oraclePseudoTables, poe2StatSet, REPLAYED_CASES } from '../testing/poe2-statset.ts';
import type { Answer, Command, LiquidityView, StatFilter } from '../types.ts';
import { newRunState } from './state.ts';
import { priceWalk } from './walk.ts';

const FIXTURE = loadFullLadder();
type Case = (typeof FIXTURE.cases)[number];
type LadderInput = NonNullable<Case['input']>;
type OldStep = NonNullable<Case['result']>['steps'][number];

const RUN_ID = 'b'.repeat(32);
// The old cases price in chaos with a divine rate of 349.7 chaos; PoE2 also needs an exalted rate before any search
// (R2). No replayed ask is in exalted, so its value moves no number. The old pricer had no currency sweep (R48): an exalted
// as dear as a divine leaves no page of a case suspicious, so its tape and spend are the old ones.
const DIVINE_CHAOS = 349.7;
const EXALTED_CHAOS = DIVINE_CHAOS;

/**
 * The three cases whose final page prices nothing (every ask own, or in an orb with no rate) while the search names more
 * matches than the page: any ask is cheaper than no price, so R48 asks twice more. Their rungs stay the old ones.
 */
const SWEPT_CASES: readonly string[] = [
  'identity-relaxed-all-at-once',
  'own-listings-emptied-the-set',
  'unconvertible-currency-refusal',
] as const;
// trade2 answers 10 ids per fetch request (S3 X15); the old tape counted those requests.
const IDS_PER_REQUEST = SUBSET_PAGE;
// A trade2 `error` body on a search is an HTTP 400 `query` error (S3 `TradeError`).
const QUERY_ERROR_STATUS = 400;

const caseOf = (name: string): Case => {
  const found = FIXTURE.cases.find((c) => c.name === `synthetic/${name}`);
  if (found === undefined) {
    throw new Error(`full-ladder.json has no case synthetic/${name}`);
  }
  return found;
};

const inputOfCase = (c: Case): LadderInput => {
  if (c.input === undefined) {
    throw new Error(`${c.name} has no input`);
  }
  return c.input;
};

// trade2 listing ids are alphanumeric (contracts `ListingIdSchema`): the old synthetic ids lose their dashes.
const idOf = (oldId: string): ListingId => ListingIdSchema.parse(oldId.replaceAll('-', ''));

const ninjaView = (): NinjaView => ({
  kind: 'missing',
  league: LeagueIdSchema.parse('Standard'),
  reason: 'disabled',
  fill: 'idle',
  fillWaitMs: null,
  storeReason: null,
});

// `expiredIds` (loose in the loader's schema): the query ids whose page fetch fails in the old case.
const expiredIdsOf = (input: LadderInput): readonly string[] => {
  const ids: unknown = 'expiredIds' in input ? input.expiredIds : undefined;
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
};

const PagesSchema = z.looseObject({ pages: z.array(z.array(z.string())).optional() });

/**
 * S13 AC30: an id the old run fetched (`pages`) with no row in `listings` came back as a bare listing (the oracle
 * cases' count pages: no price, no item, so every listing abstains). Every other id answers its listing.
 */
const bareListingsOf = (
  c: Case,
  input: LadderInput,
): readonly (readonly [ListingId, Trade2Listing])[] => {
  const known = new Set(Object.values(input.listings).map((old) => old.id));
  const fetched = (PagesSchema.parse(c).pages ?? []).flat();
  return [...new Set(fetched)]
    .filter((id) => !known.has(id))
    .map((id) => [idOf(id), { id: idOf(id), listing: {}, item: {} }] as const);
};

/** The case's market: the n-th search answers the script's n-th entry (then `rest`, then 0), a fetch its listings. */
const marketOf = (c: Case, input: LadderInput): ((command: Command) => Answer) => {
  const pool = new Map<ListingId, Trade2Listing>([
    ...bareListingsOf(c, input),
    ...Object.values(input.listings).map((old): readonly [ListingId, Trade2Listing] => [
      idOf(old.id),
      listingOf({
        id: idOf(old.id),
        amount: old.listing.price.amount,
        currency: CurrencyIdSchema.parse(old.listing.price.currency),
        indexed: old.listing.indexed,
        account: old.listing.account.name,
      }),
    ]),
  ]);
  const script = input.market.script ?? [];
  const expired = new Set(expiredIdsOf(input));
  let searches = 0;
  return (command) => {
    if (command.kind === 'fetch' && expired.has(command.queryId)) {
      // The case's query expired before its page was fetched: trade2 answers the call with no listing (R40).
      return {
        ok: true,
        value: {
          listings: [],
          missing: [],
          unasked: [],
          complete: false,
          error: {
            kind: 'trade-error',
            status: QUERY_ERROR_STATUS,
            code: null,
            message: 'the query expired',
            class: 'query',
          },
          warnings: [],
          archived: [],
        },
      };
    }
    if (command.kind === 'fetch') {
      const listings = command.ids.flatMap((id) => pool.get(id) ?? []);
      const missing = command.ids.filter((id) => !pool.has(id));
      return {
        ok: true,
        value: {
          listings,
          missing,
          unasked: [],
          complete: true,
          error: null,
          warnings: [],
          archived: [],
        },
      };
    }
    searches += 1;
    const entry = script[searches - 1] ?? input.market.rest ?? { total: 0 };
    if (entry.error !== undefined) {
      return {
        ok: false,
        error: {
          kind: 'trade-error',
          status: QUERY_ERROR_STATUS,
          code: entry.error.code,
          message: entry.error.message,
          class: 'query',
        },
      };
    }
    return {
      ok: true,
      value: {
        answer: {
          id: QueryIdSchema.parse(`search-${String(searches)}`),
          result: (entry.ids ?? []).map((id) => idOf(id)),
          total: entry.total ?? 0,
        },
        body: command.text,
        archived: null,
        recordId: null,
      },
    };
  };
};

const OldLiquiditySchema = z.array(
  z.looseObject({ stat_id: z.string(), drop_ratio_ewma: z.number(), samples: z.number() }),
);
const RequestStatsSchema = z.looseObject({
  query: z.looseObject({
    stats: z.array(z.looseObject({ filters: z.array(z.looseObject({ id: z.string() })) })),
  }),
});

/**
 * S13 AC28: the case's `liquidity` rows as the run's view, each old `stat_id` mapped to the PoE2 stat set's trade id
 * at the same rung-0 position (the first search's filter order). Every other case is the M1 path (no member).
 */
const liquidityOf = (
  c: Case,
  stats: readonly StatFilter[],
): { readonly liquidity?: LiquidityView } => {
  const rows: unknown =
    c.input !== undefined && 'liquidity' in c.input ? c.input.liquidity : undefined;
  const first = c.searches[0];
  if (rows === undefined || first === undefined) {
    return {};
  }
  const request = parseJsonText(first.requestText);
  if (!request.ok) {
    throw new Error(`${c.name}: the old request text is no JSON`);
  }
  const oldIds = RequestStatsSchema.parse(request.value).query.stats.flatMap((group) =>
    group.filters.map((filter) => filter.id),
  );
  const view = new Map(
    OldLiquiditySchema.parse(rows).flatMap((row) => {
      const id = stats[oldIds.indexOf(row.stat_id)]?.tradeIds[0];
      return id === undefined
        ? []
        : [[id, { ewma: row.drop_ratio_ewma, samples: row.samples }] as const];
    }),
  );
  return { liquidity: view };
};

const replay = (name: string) => {
  const c = caseOf(name);
  const old = inputOfCase(c);
  const stats = poe2StatSet(name);
  const input = inputOf(stats);
  const liquidity = liquidityOf(c, stats);
  const ctx = {
    ...liquidity,
    rates: ratesOf({ divine: DIVINE_CHAOS, exalted: EXALTED_CHAOS }),
    ninja: ninjaView(),
    rng: (): string => {
      throw new Error('the walk draws no run id');
    },
    tierTable: null,
    ownAccounts: old.accountName === undefined ? [] : [old.accountName],
    nowMs: old.nowMs,
    storeWritable: true,
    runId: RUN_ID,
    state: newRunState(input, {
      tierTable: null,
      ...liquidity,
      pseudoTables: oraclePseudoTables(),
    }),
    gateMs: (): number => 1000,
  };
  return { c, ...drive(priceWalk(input, ctx), marketOf(c, old)) };
};

/** The trade2 fetch requests the commands cost, as the old tape counted them. */
const fetchRequests = (commands: readonly Command[]): number =>
  commands.reduce(
    (sum, command) =>
      command.kind === 'fetch' ? sum + Math.ceil(command.ids.length / IDS_PER_REQUEST) : sum,
    0,
  );

// The old tape's first row was `strict`; S4 names it `rung0`. The other kinds are the same words.
const kindOf = (old: string): string => (old === 'strict' ? 'rung0' : old);

// The ladder's verdict set of the spec's PriceRun table (`steps` row) and AC46: R17 `quorum`, R21 `floor`, R23
// `swap-refused`. The old tape's other annotations (`anchor`, `priced`, `stale`, `insufficient`) read as none.
const S4_VERDICTS = ['quorum', 'floor', 'swap-refused'] as const;
const verdictOf = (old: OldStep): string | null => {
  const kind = old.verdict?.kind;
  return S4_VERDICTS.find((verdict) => verdict === kind) ?? null;
};

const OldDroppedSchema = z.looseObject({ dropped: z.array(z.string()).optional() });

type OldStepRow = OldStep & {
  readonly dropped?: readonly string[];
  readonly softened?: readonly string[];
};
const movedOf = (row: {
  readonly dropped?: readonly string[] | null;
  readonly softened?: readonly string[] | null;
}): number => (row.dropped?.length ?? 0) + (row.softened?.length ?? 0);

const tapeRow = (row: OldStepRow) => ({
  kind: kindOf(row.kind),
  mods: row.mods,
  total: row.total,
  moved: movedOf(row),
  verdict: verdictOf(row),
});

type SubsetNumbers = {
  readonly total: number;
  readonly comparables: number;
  readonly low: number | null;
  readonly failed?: boolean;
};

/** The floor numbers S1's `Floor` holds (R33): band, labels counted, subsets, presence-only, the 5 cheapest asks. */
type FloorNumbers = {
  readonly low: number;
  readonly high: number;
  readonly droppedIdentity: number;
  readonly presenceOnly: boolean;
  readonly subsets: readonly SubsetNumbers[];
  readonly asks: readonly number[];
};

const subsetNumbers = (subset: SubsetNumbers): SubsetNumbers => ({
  total: subset.total,
  comparables: subset.comparables,
  low: subset.low,
  ...(subset.failed === true ? { failed: true } : {}),
});

const floorNumbers = (floor: PriceRun['floor']): FloorNumbers | null =>
  floor === null
    ? null
    : {
        low: floor.low,
        high: floor.high,
        droppedIdentity: floor.droppedIdentity.length,
        presenceOnly: floor.presenceOnly === true,
        subsets: (floor.subsets ?? []).map((subset) => subsetNumbers(subset)),
        asks: floor.asks.map((ask) => ask.chaos),
      };

// The old floor's loose members (the loader's schema keeps band, median, comparables and total by name). Its median,
// comparables and total have no member on S1's `Floor`: R33 takes the run's headline numbers from the anchor page.
type OldFloor = NonNullable<NonNullable<Case['result']>['floor']> & {
  readonly droppedIdentity?: readonly string[];
  readonly presenceOnly?: boolean;
  readonly subsets?: readonly SubsetNumbers[];
  readonly asks?: readonly { readonly chaos: number }[];
};

const oldFloorNumbers = (floor: OldFloor | null): FloorNumbers | null =>
  floor === null
    ? null
    : {
        low: floor.band.low,
        high: floor.band.high,
        droppedIdentity: floor.droppedIdentity?.length ?? 0,
        presenceOnly: floor.presenceOnly === true,
        subsets: (floor.subsets ?? []).map((subset) => subsetNumbers(subset)),
        asks: (floor.asks ?? []).map((ask) => ask.chaos),
      };

describe('full-ladder replay', () => {
  it("the replayed cases are the 25 game-neutral synthetic cases of the spec table plus S13a's noise case and S13b's eight oracle cases, and each PoE2 stat set has the old rung 0 count", () => {
    expect(REPLAYED_CASES).toHaveLength(34);
    for (const name of REPLAYED_CASES) {
      const c = caseOf(name);
      expect(c.kind).toBe('synthetic');
      const mods = c.result?.steps[0]?.mods;
      if (mods !== undefined) {
        expect([name, poe2StatSet(name).length]).toStrictEqual([name, mods]);
      }
    }
  });

  it.each(REPLAYED_CASES)(
    'the game-neutral synthetic cases of full-ladder.json listed in the spec Fixture tests replay against a PoE2 stat set of the same shape and match the case row kinds, totals, moved counts, verdicts, search and fetch counts and the result status, band, mode, strict anchor and floor numbers: %s',
    (name) => {
      const { c, commands, result } = replay(name);
      const rungs = commands.filter((command) => command.sweep !== true);
      const searchesIn = (sent: readonly Command[]): number =>
        sent.filter((command) => command.kind === 'search').length;

      expect(searchesIn(rungs)).toBe(c.searches.length);
      expect(searchesIn(commands) - searchesIn(rungs)).toBe(SWEPT_CASES.includes(name) ? 2 : 0);
      expect(fetchRequests(rungs)).toBe(c.fetches.length);
      const tape = result.ok ? result.value.steps : result.error.steps;
      const steps = tape.filter((step) => step.kind !== 'currency-sweep');
      expect(steps.map((step) => step.total)).toStrictEqual(c.searches.map((s) => s.total));

      const old = c.result;
      if (old === undefined) {
        // The old ladder threw; S4 answers a refusal or a `no-market` run (spec table, R24, R37, R38, R40): the last
        // describe block pins which.
        return;
      }
      if (!result.ok) {
        throw new Error(
          `${name}: S4 refused ${result.error.kind}, the old run answered ${old.status}`,
        );
      }
      const run = result.value;
      expect(
        run.steps
          .map((step) => ({ ...step, moved: movedOf(step) }))
          .map((step) => ({
            kind: step.kind,
            mods: step.mods,
            total: step.total,
            moved: step.moved,
            verdict: step.verdict,
          })),
      ).toStrictEqual(old.steps.map((step) => tapeRow(step)));
      expect(run.spend.searches).toBe(old.searchesUsed);
      expect(run.status).toBe(old.status);
      // The old result kept a withheld band in `band`; S4 moves it to `info` (R32, R34). A thin anchor's info holds
      // the relaxed band and the identical asks (D-173): the old anchored band is R31's over them.
      const withheld = run.info === null ? null : { low: run.info.low, high: run.info.high };
      const asks = run.info?.asks?.map((ask) => ask.chaos);
      const info = withheld === null || asks === undefined ? withheld : applyAnchor(withheld, asks);
      expect(run.band ?? info).toStrictEqual(old.band);
      expect(run.mode).toStrictEqual(old.mode);
      const anchor = run.strictAnchor;
      expect(
        anchor === null
          ? null
          : {
              rung: anchor.rung,
              total: anchor.total,
              asks: anchor.asks,
              ownAsks: anchor.ownAsks,
              applied: anchor.applied,
              relaxedLow: anchor.relaxedLow,
            },
      ).toStrictEqual(
        old.strictAnchor === null
          ? null
          : {
              rung: old.strictAnchor.rung,
              total: old.strictAnchor.total,
              asks: old.strictAnchor.asks,
              ownAsks: old.strictAnchor.ownAsks,
              applied: old.strictAnchor.applied,
              relaxedLow: old.strictAnchor.relaxedLow,
            },
      );
      expect(floorNumbers(run.floor)).toStrictEqual(oldFloorNumbers(old.floor));
      expect(FETCH_LIMIT).toBe(2 * IDS_PER_REQUEST);
    },
  );

  it("synthetic/learned-noise-is-batch-dropped replays with its liquidity: the tape holds the batch drop row with the case's dropped texts and the totals, spend and result equal the case's", () => {
    const name = 'learned-noise-is-batch-dropped';
    const { c, result } = replay(name);
    if (!result.ok) {
      throw new Error(`${name}: S4 refused ${result.error.kind}`);
    }
    const run = result.value;
    const oldDropped = OldDroppedSchema.parse(c.result?.steps[1] ?? {}).dropped;
    const batch = run.steps[1];
    const stats = poe2StatSet(name);
    // D-S13a-X3: every boots line of the PoE2 shape has the same prior and goodness, so the four learned keys tie and
    // the batch takes the first two in input order. The old PoE1 priors and rolls put chaos and life first; the count
    // and every total are the case's, the positions are the PoE2 tie rule.
    const mapped = stats.slice(0, oldDropped?.length ?? 0).map((stat) => stat.text);

    expect(oldDropped).toHaveLength(2);
    expect(batch?.kind).toBe('drop');
    expect(batch?.dropped).toStrictEqual(mapped);
    expect(run.droppedMods).toStrictEqual(mapped);
    expect(run.steps.map((step) => step.total)).toStrictEqual([5, 30]);
    expect(run.spend.searches).toBe(c.result?.searchesUsed);
    expect(run.band).toStrictEqual(c.result?.band);
    expect(run.status).toBe(c.result?.status);
  });

  it("synthetic/oracle-agreed, oracle-named-another-mod, oracle-skipped-budget, oracle-skipped-fill-under-two, oracle-skipped-guess-not-foldable, oracle-skipped-zero-market, oracle-error-body-falls-back-to-the-guess and batch-drop-after-an-unconstrained-drop each replay with the case's tape, spend, result and countOracle, ids mapped to the PoE2 stat set", () => {
    const names = [
      'oracle-agreed',
      'oracle-named-another-mod',
      'oracle-skipped-budget',
      'oracle-skipped-fill-under-two',
      'oracle-skipped-guess-not-foldable',
      'oracle-skipped-zero-market',
      'oracle-error-body-falls-back-to-the-guess',
      'batch-drop-after-an-unconstrained-drop',
    ];
    for (const name of names) {
      const { c, result } = replay(name);
      if (!result.ok) {
        throw new Error(`${name}: S4 refused ${result.error.kind}`);
      }
      const run = result.value;
      const old = c.result;
      // The ids each case's countOracle names are kept in its PoE2 stat set (poe2-statset.ts), so the old one stands.
      const oldOracle: unknown = old !== undefined && 'countOracle' in old ? old.countOracle : null;
      expect([name, run.countOracle]).toStrictEqual([name, oldOracle]);
      expect([name, run.spend.searches, run.status, run.band]).toStrictEqual([
        name,
        old?.searchesUsed,
        old?.status,
        old?.band,
      ]);
      const oldByOracle = (old?.steps ?? []).map((step) =>
        'byOracle' in step && step.byOracle === true ? true : null,
      );
      expect([name, run.steps.map((step) => step.byOracle ?? null)]).toStrictEqual([
        name,
        oldByOracle,
      ]);
      const named = run.steps.find((step) => step.kind === 'oracle')?.oracle?.named ?? null;
      const byOracle = run.steps.find((step) => step.byOracle === true);
      expect([name, named]).toStrictEqual([name, byOracle?.dropped?.[0] ?? null]);
    }
  });

  it.each([
    ['identity-relaxed-all-at-once', 'no-market'],
    ['gem-mods-at-zero-buy-no-presence-rung', 'no-market'],
    ['no-market', 'no-market'],
    ['own-listings-emptied-the-set', 'no-market'],
    ['unconvertible-currency-refusal', 'no-market'],
    ['no-trade-matchable-mods', 'no-searchable-stat'],
    ['a-trade-error-body-on-a-search-throws', 'trade-error'],
  ])('where the old ladder threw, %s answers %s', (name, outcome) => {
    const { result } = replay(name);
    expect(result.ok ? result.value.status : result.error.kind).toBe(outcome);
  });
});
