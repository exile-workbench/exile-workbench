// S13 R29, R30: the count oracle's fill and its skip rules (`CountOracle.cs:367-411`,
// `SuggestLadder.Interactive.cs:173-192`).
import type { StatFilter } from '../types.ts';
import { strippedTradeId } from './body.ts';
import { domainOf, HASHED_DOMAINS, type PseudoReader } from './listing-read.ts';

/** A fill term is readable when a listing echoes its id, or when the reader folds it. */
const isReadable = (id: string, reader: PseudoReader | null): boolean => {
  const domain = domainOf(id);
  return HASHED_DOMAINS.some((hashed) => hashed === domain) || reader?.folds.has(id) === true;
};

/**
 * R29: the droppable stats with exactly one trade id, stripped, not `item.*`, and readable, as wire ids in drop
 * order. A multi-id stat already sits in its own count group; an unreadable id would speak for every listing.
 */
export const oracleFill = (
  droppable: readonly StatFilter[],
  reader: PseudoReader | null,
): readonly string[] =>
  droppable
    .flatMap((stat) => {
      const [only, ...more] = stat.tradeIds;
      return only !== undefined && more.length === 0 ? [strippedTradeId(only)] : [];
    })
    .filter((id) => !id.startsWith('item.') && isReadable(id, reader));

type OracleSkipInput = {
  readonly guess: string;
  /** Searches the run has spent. */
  readonly searches: number;
  /** The run's search budget. */
  readonly budget: number;
  /** The held rung's total. */
  readonly total: number;
  readonly fill: readonly string[];
  /** The run's priority is S12b's background. */
  readonly background: boolean;
};

/** R30: the first skip reason that holds, in R30's order, or null to ask the oracle. */
export const oracleSkip = (input: OracleSkipInput): string | null => {
  if (input.background) {
    return 'background';
  }
  if (input.searches > input.budget - 2) {
    return 'budget';
  }
  if (input.total === 0) {
    return 'zero-market';
  }
  if (input.fill.length < 2) {
    return 'fill<2';
  }
  return input.fill.includes(input.guess) ? null : 'guess-not-foldable';
};
