// S28 R4a: a PoE1 trade fetch row to the PricingInput the PoE1 price route builds (Adapter): the row's own item text with
// its mod headers rebuilt, then buildPoe1Input unchanged, the listing's own id kept out of its comparables: buildPoe1ListingInput.
// A row with no readable text is S6 R15's bad-request, a mod the text cannot be rebuilt from not-ported.
import type { Result } from '@exile-workbench/contracts';
import type { Rung0Outcome } from '../build-input.ts';
import type { ListingRequest } from '../listing/build-listing-input.ts';
import type { ListingRefusal } from '../rung0/refusals.ts';
import { buildPoe1Input, type Poe1BuildDeps } from './build-input.ts';
import { parsePoe1Row } from './listing-row.ts';
import { advancedTextOf } from './listing-text.ts';
import type { ModTable } from './mod-affixes.ts';

const UNSAID =
  "a corrupted unique's line that may be marked Unscalable Value (neither the row nor PoB says)";

const UNREADABLE = { reason: 'not-ported', cause: 'unreadable-listing' } as const;

const refused = (
  why: Pick<ListingRefusal, 'reason' | 'cause'>,
  error: string,
): Result<never, ListingRefusal> => ({
  ok: false,
  error: { ...why, error: `PoE1 listing: ${error}` },
});

export const buildPoe1ListingInput = (
  deps: Poe1BuildDeps & { readonly modTable: ModTable },
  req: ListingRequest,
): Result<Rung0Outcome, ListingRefusal> => {
  const row = parsePoe1Row(req.listing);
  if (!row.ok) {
    return refused(
      row.error.kind === 'no-text' ? { reason: 'bad-request' } : UNREADABLE,
      row.error.error,
    );
  }
  const text = advancedTextOf(row.value, deps.modTable);
  if (!text.ok) {
    return refused(UNREADABLE, text.error);
  }
  const inputOf = (itemText: string) =>
    buildPoe1Input(deps, {
      itemText,
      unidUnique: null,
      league: req.league,
      trade: req.trade,
    });
  const built = inputOf(text.value);
  if (!built.ok || built.value.kind !== 'input') {
    return built;
  }
  const marked = advancedTextOf(row.value, deps.modTable, 'marked');
  if (marked.ok && marked.value !== text.value) {
    const other = inputOf(marked.value);
    if (!other.ok || other.value.rung0Hash !== built.value.rung0Hash) {
      return refused(UNREADABLE, UNSAID);
    }
  }
  // rung0Hash leaves excludeListingIds out (`rung0/rung0-hash.ts`), so the hash stays the text's.
  return {
    ok: true,
    value: { ...built.value, input: { ...built.value.input, excludeListingIds: [row.value.id] } },
  };
};
