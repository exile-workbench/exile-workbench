// LadderPolicy (S23 R17): the game facts S4's one walk reads, never a branch on the game. Pattern: Strategy
// (`old: service-dotnet/src/Ladder/Suggest/ILadderPolicy.cs`, `Poe1LadderPolicy.cs:13-55`).
import type { Game, Result, Trade2SearchBody } from '@exile-workbench/contracts';
import type { NotPorted } from '../query/item-filters.ts';
import type { PricingInput, RunContext, StatFilter } from '../types.ts';

export type RateId = 'divine' | 'exalted';

/** R48: a main currency the trade site may order by a wrong ratio. */
export type SweepCurrency = RateId | 'chaos';

/** One rung's search body and its exact JSON text. */
export type BuiltQuery = Result<{ body: Trade2SearchBody; text: string }, NotPorted>;

export type LadderPolicy = {
  readonly game: Game;
  /** The unit `showPrice` falls back to below the divine rate. */
  readonly unitCurrency: 'exalted' | 'chaos';
  /** A missing or non-positive one refuses `no-rates` before the first search. */
  readonly requiredRates: readonly RateId[];
  /** S24 R29: a band low at or under this many chaos marks the item trash; null: this game marks none. */
  readonly trashMaxChaos: number | null;
  /** R48: the main currencies a page is checked for hidden cheaper asks in; empty: this game is never swept. */
  readonly sweepCurrencies: readonly SweepCurrency[];
  /** The count oracle folds a foreign listing's `pseudo.*` totals. */
  readonly usesPseudo: boolean;
  /** The game declares the count oracle. */
  readonly usesCountOracle: boolean;
  /** Whether a run asks the oracle it declares (S30 R3): false, and no oracle row. */
  readonly readsCountOracle: boolean;
  /** Tier depth enters the drop key. */
  readonly usesWeights: boolean;
  /** Trade stat hashes that take the top class prior on an amulet (`old: Ladder/DropOrder.cs:77-86`). */
  readonly amuletCarryHashes: ReadonlySet<string>;
  /**
   * One run's tier depth reader over the item's base (null where no tier of the mod rolls there), or null when the
   * run holds no table of this game: the run ranks without depth.
   */
  readonly tierDepthOf: (
    category: string | null,
    baseType: string | null,
    tables: Pick<RunContext, 'tierTable' | 'poe1TierTable'>,
  ) => ((stat: StatFilter) => number | null) | null;
  /** The body every rung sends; the PoE1 builder arrives as the run's port (S23 R20). */
  readonly buildQuery: (
    input: PricingInput,
    activeStats: readonly StatFilter[],
    ports: Pick<RunContext, 'poe1Request'>,
  ) => BuiltQuery;
  /** Never an ordinary drop: relaxed by roll first, dropping it is a labelled floor. */
  readonly isIdentity: (stat: StatFilter) => boolean;
};
