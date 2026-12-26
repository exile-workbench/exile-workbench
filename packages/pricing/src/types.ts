// S4's inputs and outputs (spec `inputs`, `outputs`, the pipeline shape). S3's client types are declared by
// shape here: `packages/pricing` imports `@exile-workbench/contracts` only.
import type {
  CurrencyId,
  Game,
  LeagueId,
  ListingId,
  PriceRefusalReason,
  PriceStep,
  QueryId,
  Result,
  Spend,
  Trade2Listing,
  Trade2SearchAnswer,
  Trade2SearchBody,
  TradeError,
} from '@exile-workbench/contracts';
import type { ExchangePart, ExchangeRefusal, NinjaView, RateTable } from './ninja/types.ts';
import type { PseudoTables } from './oracle/pseudo-tables.ts';

// --- S3 by shape (packages/trade/src/client/types.ts, packages/trade/src/bank/types.ts:65) ---

/** S5's pointer to an archive line. */
type ArchiveRef = {
  readonly file: string;
  readonly offset: number;
  readonly length: number;
};

/** A request S3's client refused before the transport. */
export type Refused = {
  readonly kind: 'refused';
  readonly reason:
    'budget' | 'stopped' | 'not-securable' | 'invalid-input' | 'no-session' | 'archive-down';
  readonly retryAfterMs: number | null;
  readonly detail: string;
};

/** S3's transport failure. */
export type TransportFailure = {
  readonly kind: 'transport';
  readonly cause:
    'network' | 'timeout' | 'aborted' | 'too-large' | 'challenge' | 'http' | 'shape' | 'one-sender';
  readonly status: number | null;
  readonly detail: string;
  readonly retryAfterMs: number | null;
  readonly headers?: Readonly<Record<string, string>>;
  readonly bytesRead?: number;
};

/** Every error a trade call answers. */
export type CallError = TradeError | Refused | TransportFailure;

export type Trade2SearchResult = {
  readonly answer: Trade2SearchAnswer;
  /** The exact JSON text sent (S3's `QueryBody`). */
  readonly body: string;
  readonly archived: ArchiveRef | null;
  readonly recordId: string | null;
};

export type Trade2FetchOutcome = {
  /** In the order of the requested ids. */
  readonly listings: readonly Trade2Listing[];
  readonly missing: readonly ListingId[];
  readonly unasked: readonly ListingId[];
  readonly complete: boolean;
  readonly error: CallError | null;
  readonly warnings: readonly string[];
  readonly archived: readonly { readonly ref: ArchiveRef | null; readonly index: number }[];
};

// --- inputs ---

/** One stat row of rung 0 (S6 builds it). */
export type StatFilter = {
  /** Trade ids; several make a `count` group. */
  readonly tradeIds: readonly string[];
  readonly text: string;
  readonly statRef: string;
  readonly tag: string;
  readonly roll: {
    readonly min: number | null;
    /** S6 R18: the min the game's own rounding asks for, one step under `min`; absent when they are the same. */
    readonly looseMin?: number;
    readonly max: number | null;
    /** A decimal roll (softened to 0.01). */
    readonly dp: boolean;
    readonly tradeInvert: boolean;
    readonly goodness: number | null;
  } | null;
  readonly option: number | null;
  /** The tier of each source modifier, null when untiered. */
  readonly sourceTiers: readonly (number | null)[];
  /** S13 R24: the name of each source modifier in the order of `sourceTiers`, null when unnamed (plan decision P2). */
  readonly sourceNames?: readonly (string | null)[];
  readonly hidden: boolean;
  readonly disabled: boolean;
};

/** S13 R22: one learned row of `mod_liquidity`, the EWMA stored unclamped. */
export type LiquidityRow = { readonly ewma: number; readonly samples: number };

/** S13 R21: stat_id -> row, for one (league, category). */
export type LiquidityView = ReadonlyMap<string, LiquidityRow>;

export type DropKeySource = 'prior' | 'blended' | 'learned';

/** S13 R22: a stat's drop key for one run and where it came from. */
export type KeyedStat = { readonly key: number; readonly source: DropKeySource };

/** PoE2 tier depth inputs (`src/Ladder/Poe2TierTable.cs:14-49`), built by game-data from PoB2. */
export type Poe2TierTable = {
  /** Per trade stat hash, every rolled entry: weight keys and values pair up. */
  readonly entries: ReadonlyMap<
    string,
    readonly { readonly keys: readonly string[]; readonly weights: readonly number[] }[]
  >;
  /** Per base type, the PoB2 tags of its unshadowed row. */
  readonly baseTags: ReadonlyMap<string, readonly string[]>;
};

/** PoE1 tier depth inputs (S23 R2), built by game-data from PoB1 (`data/poe1/{mod-weights,bases}.json`). */
export type Poe1TierTable = {
  /** Per trade stat key, every PoB1 mod entry APT reads as that stat: weight keys and values pair up. */
  readonly entries: ReadonlyMap<
    string,
    readonly { readonly keys: readonly string[]; readonly weights: readonly number[] }[]
  >;
  /** Per base type, its PoB1 tags and which armour values it carries (`old: Ladder/DropOrder.cs:149`). */
  readonly bases: ReadonlyMap<
    string,
    {
      readonly tags: readonly string[];
      readonly armour: boolean;
      readonly evasion: boolean;
      readonly energyShield: boolean;
    }
  >;
};

type SearchFilter = {
  readonly name: string | null;
  readonly nameTrade: string | null;
  readonly baseType: string | null;
  readonly baseTypeTrade: string | null;
  readonly category: string | null;
  readonly disabled: boolean;
};

type MinMax = {
  readonly min: number | null;
  readonly max: number | null;
  readonly disabled: boolean;
};

/** The parsed item's exchange record (S8 inputs). */
type ExchangeRecord = {
  readonly refName: string;
  readonly tradeTag: CurrencyId | null;
  readonly stackSize: number | null;
};

export type PricingInput = {
  readonly game: Game;
  readonly league: LeagueId;
  readonly mode: 'ladder' | 'exact' | 'exchange';
  /** Exact mode only. */
  readonly fallbackWithoutStats: boolean;
  readonly item: {
    readonly rarity: string;
    readonly category: string | null;
    readonly itemClass: string | null;
    readonly name: string | null;
    readonly baseType: string | null;
    readonly stackSize: number | null;
  };
  readonly filters: {
    readonly searchExact: SearchFilter;
    readonly searchRelaxed: SearchFilter | null;
    readonly rarity: string | null;
    readonly itemLevel: {
      readonly value: number;
      readonly max: number | null;
      readonly disabled: boolean;
    } | null;
    readonly quality: MinMax | null;
    readonly augmentSockets: MinMax | null;
    readonly mapTier: MinMax | null;
    /** A gem's level and socket count (EE2 createGemFilters); absent on every other item, so its hash is unchanged. */
    readonly gemLevel?: MinMax;
    readonly gemSockets?: MinMax;
    /** S19 R7 (13.12.2026): a trial coin's area level; absent on every other item, so its hash is unchanged. */
    readonly areaLevel?: MinMax;
    /**
     * A kind that cannot be unidentified (a gem, a Wombgift, a trial coin, a socketable): its search carries no `identified`
     * member, for the site answers nothing to `"true"` (S4 R5 amendment 13.12.2026). Absent on every other item.
     */
    readonly neverUnidentified?: true;
    readonly unidentified: { readonly value: boolean; readonly disabled: boolean };
    /** Null: EE2 built no corrupted filter (a waystone), and no corrupted flag is written (S4 R6, D42). */
    // `twice` only on a corrupted item: whether it is corrupted twice (EE2 e131141f, D44).
    readonly corrupted: {
      readonly value: boolean;
      readonly exact: boolean;
      readonly twice?: boolean;
    } | null;
    readonly mirrored: { readonly disabled: boolean } | null;
    readonly fractured: boolean | null;
  };
  readonly trade: {
    readonly collapse: 'api' | 'app' | null;
    readonly currency: CurrencyId | null;
    readonly listed: string | null;
  };
  readonly stats: readonly StatFilter[];
  /** At most `EXCLUDE_MAX`. */
  readonly excludeListingIds: readonly ListingId[];
  readonly exchange: ExchangeRecord | null;
  /**
   * S23 R11, R20 (D-S23X-22): a PoE1 input's APT `ItemFilters` of the active preset, as rung 0 left them, opaque here;
   * the PoE1 request builder hands them to APT's `createTradeRequest`. Absent on a PoE2 input.
   */
  readonly aptFilters?: unknown;
};

/**
 * S23 R20 (plan D-S23P-2): APT's `createTradeRequest` over the input's filters and the active stats, implemented in
 * game-data and handed to a PoE1 run, because pricing cannot import game-data. The error is `NotPorted`'s shape.
 */
export type Poe1RequestBuilder = (
  input: PricingInput,
  activeStats: readonly StatFilter[],
) => Result<
  { readonly body: Trade2SearchBody; readonly text: string },
  { readonly kind: 'not-ported'; readonly error: string }
>;

export type RunContext = {
  readonly rates: RateTable | null;
  readonly ninja: NinjaView;
  /** Answers the 32 lower-case hex `runId`. */
  readonly rng: () => string;
  /** Null when unreadable: the run ranks without depth. */
  readonly tierTable: Poe2TierTable | null;
  readonly ownAccounts: readonly string[];
  /** Read once per run from the injected clock. */
  readonly nowMs: number;
  readonly storeWritable: boolean;
  /**
   * S13 R21 (plan decision P3): absent = no liquidity read (the M1 path, an empty view), null = the read failed with
   * `liquidityError` its error kind (R23).
   */
  readonly liquidity?: LiquidityView | null;
  readonly liquidityError?: string;
  /** S13 R39 (plan decision P6): absent = no pseudo reader, the oracle folds no pseudo stat. */
  readonly pseudoTables?: PseudoTables;
  /** S13 R30: S12b's background run (the market-watch cold start) skips the oracle. Absent = a click run. */
  readonly priority?: 'click' | 'background';
  /**
   * The most searches the run sends, sweeps included: past it the run ends with what it has. A background run's (S12b R18,
   * at least `MAX_SEARCHES`) is the end of everything; beside any other's goes the held rolls' one retry (R13, S42 AC59).
   * Absent = R11's and R48's budgets alone.
   */
  readonly maxSearches?: number;
  /** R49: the next search is asked while an anchor or quorum page loads. Absent = one command at a time. */
  readonly asksAhead?: true;
  /**
   * S23 R2, R3 (D-S23X-1): the PoE1 tables beside PoE2's `tierTable`, whose type S4's unedited tests pin. Absent or
   * null: a PoE1 run ranks without depth.
   */
  readonly poe1TierTable?: Poe1TierTable | null;
  /** S23 R20: the PoE1 body builder; a PoE1 run without it refuses `not-ported`. */
  readonly poe1Request?: Poe1RequestBuilder;
};

export type PricingDeps = {
  /** `text` is the exact body JSON text. */
  readonly search: (
    text: string,
    signal: AbortSignal,
  ) => Promise<Result<Trade2SearchResult, CallError>>;
  /** At most `FETCH_LIMIT` ids, S3 chunks them by 10. */
  readonly fetch: (
    queryId: QueryId,
    ids: readonly ListingId[],
    signal: AbortSignal,
  ) => Promise<Result<Trade2FetchOutcome, CallError>>;
  readonly delay: (ms: number, signal: AbortSignal) => Promise<void>;
  /** S2's gate for the family after a GGG 429, at least 1000 ms. */
  readonly gateMs: (family: 'search' | 'fetch') => number;
  readonly priceExchange: (
    record: ExchangeRecord,
    view: NinjaView,
  ) => Result<ExchangePart, ExchangeRefusal>;
  /** Every page fetched whole, strangers and own; a currency sweep's as the page it was merged into (R48). */
  readonly onPage: (listings: readonly Trade2Listing[]) => void;
  /** Every tape row. */
  readonly onStep: (step: PriceStep) => void;
  /**
   * S21 R10: once per walk command, before it: `searchN` the searches asked so far, this one included, `budget`
   * the search budget in force (`budgetNow`, plus the currency sweeps asked, R48). Information only: it changes no command.
   */
  readonly onCall?: (call: {
    readonly family: 'search' | 'fetch';
    readonly searchN: number;
    readonly budget: number;
  }) => void;
  /** The daemon's stop signal, never the request's. */
  readonly signal: AbortSignal;
};

// --- the walk ---

export type Command =
  | {
      readonly kind: 'search';
      readonly body: Trade2SearchBody;
      readonly text: string;
      /** R48: a currency sweep's call; a refusal the run did not wait leaves the page instead of ending the run. */
      readonly sweep?: true;
    }
  | {
      readonly kind: 'fetch';
      readonly queryId: QueryId;
      readonly ids: readonly ListingId[];
      readonly sweep?: true;
    };

export type Answer = Result<Trade2SearchResult | Trade2FetchOutcome, CallError>;

// --- outputs ---

export type PricingRefusalKind = PriceRefusalReason;

export type PricingRefusal = {
  readonly kind: PricingRefusalKind;
  readonly error: string;
  readonly retryAfterMs: number | null;
  readonly spend: Spend;
  readonly steps: readonly PriceStep[];
};
