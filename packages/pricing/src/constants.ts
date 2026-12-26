// The spec's Constants table (S4): each name with its value, evidence paths name the old repo.

/** Searches per click (`src/Ladder/Suggest/SuggestLadder.cs:27`). */
export const MAX_SEARCHES = 5 as const;

/** Searches per click while the droppable set is empty (`SuggestLadder.cs:31`). */
export const MAX_SEARCHES_IDENTITY = 10 as const;

/** The drop loop runs while the total is below this (`SuggestLadder.cs:21`). */
export const TARGET_COMPARABLES = 16 as const;

/** Stranger asks after the MAD filter that stop the walk on a quorum rung (`SuggestLadder.cs:24`). */
export const STOP_COMPARABLES = 8 as const;

/** Ids per fetch command (`SuggestLadder.cs:34`). */
export const FETCH_LIMIT = 20 as const;

/** Ids a floor subset fetches (`SuggestLadder.Floor.cs:120`). */
export const SUBSET_PAGE = 10 as const;

/** The cheapest stranger ask over the relaxed band low that applies the anchor (`SuggestLadder.cs:38`). */
export const STRICT_ANCHOR_RATIO = 2 as const;

/** An applied anchor over at most this many stranger asks is thin (`src/Store/AnchorQuorum.cs:15`). */
export const ANCHOR_THIN_MAX_ASKS = 2 as const;

/** At or below this many chaos an item is not worth listing (`old: ipc/reprice.ts:14`). */
export const TRASH_MAX_CHAOS = 2 as const;

/** Kept asks below this price nothing (`src/Ladder/Summarise.cs:71`). */
export const MIN_COMPARABLES = 5 as const;

/** Mode over median (either way) above this sets `priceFixing`: the asks lie far apart, none is proven bait (`Summarise.cs:75`). */
export const PRICE_FIXING_DIVERGENCE = 2 as const;

/** The modified z-score's scale (`src/Ladder/RobustStats.cs:13`). */
export const MAD_SCALE = 0.6745 as const;

/** The modified z-score an ask may reach and stay (`RobustStats.cs:15`). */
export const MODIFIED_Z_CUTOFF = 3.5 as const;

/** The band's quantiles (`Summarise.cs:141`). */
export const BAND_LOW_Q = 0.2 as const;
export const BAND_HIGH_Q = 0.6 as const;

/** tau*: information only, never the headline (`ts/recommend-note.ts:25`). */
export const MARKET_ASK_QUANTILE = 0.33 as const;

/** An ask at most this many days old is fresh, inclusive (`src/Store/ListingAge.cs:18`). */
export const FRESH_MAX_DAYS = 2 as const;

/** `src/Ladder/Suggest/SoftenMin.cs:19`. */
export const SOFTEN_FACTOR = 0.85 as const;

/** Soften steps, each measured from the original min (`SoftenMin.cs:24-34`). */
export const STEPS_EMPTY = [0.5, 0.25] as const;
export const STEPS_THIN = [0.85, 0.5] as const;
export const STEPS_IDENTITY = [0.85] as const;

/** A single-move rung multiplying the total by at least this is a population swap (`src/Ladder/DropOrder.cs:47`). */
export const POPULATION_SWAP_RATIO = 15 as const;

/** The drop key's class prior, indexed by class 0..5 (`DropOrder.cs:62`). */
export const CLASS_PRIOR = [1.2, 1.6, 2.2, 2.8, 3.5, 10] as const;

/**
 * `tierWeight`'s numbers (`DropOrder.cs:114-143`): the base by best tier, the untiered weights, and the
 * depth factor `clamp(depth / depthDivisor, depthFactorMin, depthFactorMax)`.
 */
export const TIER_WEIGHT = {
  t1: 2.5,
  t2: 1.8,
  t3: 1.3,
  otherTier: 1,
  untieredImplicit: 2.5,
  untiered: 1,
  depthDivisor: 8,
  depthFactorMin: 0.4,
  depthFactorMax: 1,
} as const;

/** The exact path: one search, one page of this many ids (`src/Ladder/Suggest/ExactSuggest.cs:20-23`). */
export const EXACT_PAGE_SIZE = 10 as const;
export const EXACT_SEARCHES = 1 as const;

/** The exact path with its stat-less fallback (`src/Workers/AgentPricer.cs:283, 327`). */
export const EXACT_FALLBACK_SEARCHES = 2 as const;

/**
 * R48: a currency whose cheapest hidden ask could cost less than this share of the page's price is asked for alone.
 * Under 1, so an ask that would barely move the price buys no search.
 */
export const SWEEP_PRICE_SHARE = 0.9 as const;

/**
 * R48: the largest error of the trade site's currency order a sweep looks behind. The errors measured were about 4 to 30
 * times; past this factor the cheap ask that would have to be hidden is bait or a broken rate, not the market.
 */
export const MAX_ORDER_ERROR = 50 as const;

/** R48: the currency sweep's own searches per run, beside the search budget (`MAX_SEARCHES`). */
export const MAX_SWEEP_SEARCHES = 2 as const;

/** At most this many `excludeListingIds` (`tfx/agent-price-item-poe2.json` comment). */
export const EXCLUDE_MAX = 50 as const;

/** The longest bank refusal a run waits out (`AgentPricer.cs:155-156`). */
export const MAX_REFUSAL_WAIT_MS = 120_000 as const;

/** Refusals a run waits out (`AgentPricer.cs:529-545`). */
export const REFUSALS_WAITED_PER_RUN = 1 as const;

/** A chaos headline under this shows in exalted (`src/Store/ShownPrice.cs:22-26`). */
export const EXALTED_BELOW_CHAOS = 1 as const;
