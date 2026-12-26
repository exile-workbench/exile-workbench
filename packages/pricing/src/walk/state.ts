// S4's per-run state (spec data section, `RunState`): built by `newRunState` for one click and dropped
// at its end. Nothing here lives at module level (R3: the caches die with the run).
import type {
  CountOracle,
  Game,
  CountVote,
  FloorSubset,
  ModVectorEntry,
  PriceRung,
  PriceStep,
  QueryId,
  Trade2Listing,
  Trade2SearchBody,
} from '@exile-workbench/contracts';
import type { SoftenPath } from '../numbers/soften.ts';
import { keyedStat } from '../liquidity/blend.ts';
import type { PseudoReader } from '../oracle/listing-read.ts';
import { pseudoReaderOf } from '../oracle/pseudo-reader.ts';
import { policyOf } from '../policy/index.ts';
import type { BuiltQuery, LadderPolicy, SweepCurrency } from '../policy/types.ts';
import { dropKey } from '../rank/drop-order.ts';
import type {
  KeyedStat,
  LiquidityView,
  PricingInput,
  RunContext,
  StatFilter,
  Trade2SearchResult,
} from '../types.ts';

/** One tape row; the walk sets `total` and `verdict` after the search answers. */
export type Step = { -readonly [K in keyof PriceStep]: PriceStep[K] };

export type Rung = PriceRung;

/** The strict anchor (R15): what the run froze on its first rung with a market. */
type AnchorSnapshot = {
  readonly text: string;
  readonly body: Trade2SearchBody;
  readonly queryId: QueryId;
  readonly modVector: readonly ModVectorEntry[];
  readonly droppedCount: number;
  readonly loweredMins: boolean;
  readonly total: number;
  /** 0 for rung 0, -1 for the dial's last rung, else the relaxation count when taken. */
  readonly rung: number;
  /** Its thin page would not fetch (R15, R40): it holds no stranger. */
  failed: boolean;
};

/** R48: what the run's currency sweeps asked and left unasked. */
export type SweepRecord = {
  /** The sweeps' own searches, counted in `spend.searches` too and never against the search budget. */
  searches: number;
  /**
   * By the search text of each page checked: the suspicious currencies a failed or capped sweep left unchecked. The run
   * warns of its answering page's only, and a page in here is never checked again.
   */
  readonly unchecked: Map<string, readonly SweepCurrency[]>;
  /** The page the last sweep merged its asks into, for the driver to hand out once. */
  merged: readonly Trade2Listing[] | null;
};

export const newSweepRecord = (): SweepRecord => ({
  searches: 0,
  unchecked: new Map(),
  merged: null,
});

export type RunState = {
  /** Ordered: the body lists the mods in this order, so a restore rebuilds it in order. */
  active: StatFilter[];
  readonly originalMins: Map<StatFilter, number>;
  readonly identityRolls: Map<
    StatFilter,
    { readonly min: number | null; readonly max: number | null }
  >;
  readonly steps: Step[];
  readonly rungs: Rung[];
  readonly droppedMods: string[];
  loweredMins: boolean;
  dial: { readonly path: SoftenPath; readonly factor: number; readonly step: number } | null;
  emptyStep: number;
  anchor: AnchorSnapshot | null;
  anchorStep: number;
  readonly pages: Map<QueryId, Trade2Listing[]>;
  readonly quorumVerdicts: Map<QueryId, boolean>;
  /** Keyed by the exact body text (R3). */
  readonly answered: Map<string, Trade2SearchResult>;
  /** Keyed by the requested ids in order (R3). */
  readonly fetched: Map<string, Trade2Listing[]>;
  readonly spend: { searches: number; fetches: number };
  readonly sweep: SweepRecord;
  /** S4 R13: the held rolls' own retry, counted in `spend.searches` too and never against the search budget. */
  heldSearches: 0 | 1;
  /** The caller's limit, sweeps included, read through `searchCap`; Infinity for a click. */
  readonly maxSearches: number;
  refusalsWaited: 0 | 1;
  fetchFailures: number;
  floorMode: boolean;
  readonly floorSubsets: FloorSubset[];
  floorPresenceOnly: boolean;
  readonly droppedIdentity: string[];
  readonly relaxedIdentity: string[];
  lastDropUnconstrained: boolean;
  relaxations: number;
  tierFallback: string | null;
  /** R36: the run's `excludeListingIds`, out of every search's ids and total as it is answered. */
  readonly excluded: PricingInput['excludeListingIds'];
  /** The tier depth of a stat for the drop key: null without a tier table. */
  readonly depthOf: (stat: StatFilter) => number | null;
  /** S13 R22: the stat's drop key for this run, computed once and read by every order and the preview. */
  readonly keyOf: (stat: StatFilter) => KeyedStat;
  /** S13 R27, R38: the run's one oracle observation, null until it is asked. */
  countOracle: CountOracle | CountVote | null;
  /** S13 R32: keyed by the count body's text. */
  readonly oracleAnswered: Map<string, CountOracle | CountVote>;
  /** S13 R39: null without the run's pseudo tables. */
  readonly pseudoReader: PseudoReader | null;
  /** S13 R30: the run's priority is background. */
  readonly background: boolean;
  /** S23 R17: the game facts of this run; the walk reads none elsewhere. */
  readonly policy: LadderPolicy;
  /** The policy's body builder with the run's ports bound (S23 R20). */
  readonly buildRung: (input: PricingInput, activeStats: readonly StatFilter[]) => BuiltQuery;
};

/** The M1 path and an unreadable read (R23) both rank by the prior. */
const emptyView = (): LiquidityView => new Map();

type StateInput = {
  /** Absent reads as PoE2 (S4's callers). */
  readonly game?: Game;
  readonly stats: PricingInput['stats'];
  readonly item: Pick<PricingInput['item'], 'baseType'> &
    Partial<Pick<PricingInput['item'], 'category'>>;
  /** R36: the one source of the run's exclusions, read by every search and the final page. */
  readonly excludeListingIds: PricingInput['excludeListingIds'];
};

type StateContext = Pick<
  RunContext,
  | 'tierTable'
  | 'poe1TierTable'
  | 'liquidity'
  | 'pseudoTables'
  | 'priority'
  | 'maxSearches'
  | 'poe1Request'
>;

/** The run's tier depth and its one drop key per stat, both over the policy's facts (S23 R17). */
const rankersOf = (
  input: StateInput,
  ctx: StateContext,
  policy: LadderPolicy,
): Pick<RunState, 'depthOf' | 'keyOf'> => {
  const category = input.item.category ?? null;
  const tierDepth = policy.usesWeights
    ? policy.tierDepthOf(category, input.item.baseType, ctx)
    : null;
  const depth = (stat: StatFilter): number | null => (tierDepth === null ? null : tierDepth(stat));
  const view = ctx.liquidity ?? emptyView();
  // A relaxed identity copy is its own object: its key equals its twin's, since no roll feeds the key.
  const keys = new Map<StatFilter, KeyedStat>();
  const keyOf = (stat: StatFilter): KeyedStat => {
    let keyed = keys.get(stat);
    if (keyed === undefined) {
      keyed = keyedStat(stat, { prior: dropKey(stat, depth(stat), { policy, category }), view });
      keys.set(stat, keyed);
    }
    return keyed;
  };
  return { depthOf: depth, keyOf };
};

/** A fresh state per run: the enabled stats active in input order, every cache and counter empty. */
export const newRunState = (input: StateInput, ctx: StateContext): RunState => {
  const policy: LadderPolicy = policyOf(input.game ?? 'poe2');
  const ports = ctx.poe1Request === undefined ? {} : { poe1Request: ctx.poe1Request };
  const { depthOf, keyOf } = rankersOf(input, ctx, policy);
  return {
    active: input.stats.filter((stat) => !stat.disabled),
    originalMins: new Map(),
    identityRolls: new Map(),
    steps: [],
    rungs: [],
    droppedMods: [],
    loweredMins: false,
    dial: null,
    emptyStep: -1,
    anchor: null,
    anchorStep: -1,
    pages: new Map(),
    quorumVerdicts: new Map(),
    answered: new Map(),
    fetched: new Map(),
    spend: { searches: 0, fetches: 0 },
    sweep: newSweepRecord(),
    heldSearches: 0,
    maxSearches: ctx.maxSearches ?? Infinity,
    refusalsWaited: 0,
    fetchFailures: 0,
    floorMode: false,
    floorSubsets: [],
    floorPresenceOnly: false,
    droppedIdentity: [],
    relaxedIdentity: [],
    lastDropUnconstrained: false,
    relaxations: 0,
    tierFallback: null,
    excluded: input.excludeListingIds,
    depthOf,
    keyOf,
    countOracle: null,
    oracleAnswered: new Map(),
    pseudoReader:
      ctx.pseudoTables === undefined || !policy.usesPseudo
        ? null
        : pseudoReaderOf(input.stats, ctx.pseudoTables),
    background: ctx.priority === 'background',
    policy,
    buildRung: (rungInput, activeStats) => policy.buildQuery(rungInput, activeStats, ports),
  };
};
