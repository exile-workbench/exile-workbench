// S12b R26: a trade2 fetch row to the PricingInput the item's own text builds (Adapter): the row is written as
// the Advanced Mod Description text EE2 reads, then buildInput's rung-0 steps run over it unchanged and the
// listing's own id is kept out of its comparables (old `AgentPriceRoutes.cs:1093-1110`).
import type { LeagueId, ListingId, Result } from '@exile-workbench/contracts';
import {
  buildInput,
  type BuildDeps,
  type BuildRequest,
  type Rung0Outcome,
} from '../build-input.ts';
import type { TradeOptions } from '../rung0/preset-input.ts';
import type { ListingRefusal } from '../rung0/refusals.ts';
import { listingTextOf } from './listing-text.ts';
import { PlainItemSchemas, plainKindOf, plainTextOf } from './plain-item.ts';
import { parseListingRow, parseRowWith } from './trade2-item.ts';

export type ListingRequest = {
  readonly listing: unknown;
  readonly league: LeagueId;
  readonly trade: TradeOptions;
} & Pick<BuildRequest, 'passLine'>;

/** Bump it when a listing once refused may build, or its cause is named another way: an older refused row counts as no run (S12b R3). */
export const LISTING_INPUT_VERSION = 6;

const refuse = (
  cause: NonNullable<ListingRefusal['cause']>,
  error: string,
): Result<never, ListingRefusal> => ({
  ok: false,
  error: { reason: 'not-ported', cause, error: `trade2 listing: ${error}` },
});

const issueText = (issue: { readonly path: string; readonly message: string }): string =>
  `${issue.path}: ${issue.message}`;

type Written = {
  readonly id: ListingId;
  readonly itemText: string;
  readonly unrevealed: boolean;
};

/** The row as its item's text: a gem or a currency item by its own short form, any other as the advanced copy. */
const writtenOf = (listing: unknown): Result<Written, string> => {
  const plain = plainKindOf(listing);
  if (plain !== null) {
    const row = parseRowWith(listing, PlainItemSchemas[plain]);
    return row.ok
      ? {
          ok: true,
          value: { id: row.value.id, itemText: plainTextOf(row.value.item), unrevealed: false },
        }
      : { ok: false, error: issueText(row.error) };
  }
  const row = parseListingRow(listing);
  if (!row.ok) {
    return { ok: false, error: issueText(row.error) };
  }
  const { id, item } = row.value;
  const text = listingTextOf(item);
  return text.ok
    ? {
        ok: true,
        value: { id, itemText: text.value, unrevealed: item.veiledMods !== undefined },
      }
    : text;
};

/** R26: the listing's rung-0 input with its own id in excludeListingIds, or buildInput's refusal of the same item with its listing cause. */
export const buildListingInput = (
  deps: BuildDeps,
  req: ListingRequest,
): Result<Rung0Outcome, ListingRefusal> => {
  const written = writtenOf(req.listing);
  if (!written.ok) {
    return refuse('unreadable-listing', written.error);
  }
  const { id, itemText, unrevealed } = written.value;
  const built = buildInput(deps, {
    itemText,
    unidUnique: null,
    league: req.league,
    trade: req.trade,
    ...(req.passLine === undefined ? {} : { passLine: req.passLine }),
  });
  if (!built.ok) {
    // The price check names the kind (`Veiled Ring`), the user can act on the cause: reveal it.
    return unrevealed
      ? { ok: false, error: { ...built.error, cause: 'unrevealed-modifier' } }
      : built;
  }
  if (built.value.kind !== 'input') {
    return built;
  }
  // rung0Hash leaves excludeListingIds out (`rung0/rung0-hash.ts`), so the hash stays the text's.
  return {
    ok: true,
    value: { ...built.value, input: { ...built.value.input, excludeListingIds: [id] } },
  };
};
