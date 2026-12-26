// One fetch chunk's answer matched to its asked ids (S3 R14): order by id, nulls missing, strays named.
import type { ListingId, Trade2FetchAnswer, Trade2Listing } from '@exile-workbench/contracts';

/** A listing's archived page and its position in that page's `result`. */
type ArchivedPosition<Ref> = { readonly ref: Ref; readonly index: number };

/** One chunk's part of `Trade2FetchOutcome`: `listings[i]`'s raw form is the page at `archived[i]`. */
export type AssembledChunk<Ref> = {
  readonly listings: Trade2Listing[];
  readonly missing: ListingId[];
  /** How many of `missing` got no answer at all: more ids than the answer holds nulls (S29 R4). */
  readonly absent: number;
  readonly warnings: string[];
  readonly archived: ArchivedPosition<Ref>[];
};

type Entry = { readonly listing: Trade2Listing; readonly index: number };

/** Indexes the answer's entries by id, keeping the first entry per id and naming every dropped one. */
const indexEntries = (
  asked: ReadonlySet<ListingId>,
  answer: Trade2FetchAnswer,
): { readonly byId: Map<ListingId, Entry>; readonly warnings: string[] } => {
  const byId = new Map<ListingId, Entry>();
  const warnings: string[] = [];
  answer.result.forEach((listing, index) => {
    if (listing === null) {
      return;
    }
    if (!asked.has(listing.id)) {
      warnings.push(`dropped unrequested entry ${listing.id} at ${String(index)}`);
    } else if (byId.has(listing.id)) {
      warnings.push(`dropped duplicate entry ${listing.id} at ${String(index)}`);
    } else {
      byId.set(listing.id, { listing, index });
    }
  });
  return { byId, warnings };
};

/**
 * Orders one chunk's listings by `askedIds`. A null or absent entry puts its id in `missing`.
 * Listings are the parsed entries themselves, never re-serialized: their raw form is `recordRef`'s page.
 */
export const assembleChunk = <Ref>(
  askedIds: readonly ListingId[],
  answer: Trade2FetchAnswer,
  recordRef: Ref,
): AssembledChunk<Ref> => {
  // A Set keeps first-ask order: a repeated asked id is answered once (R13 drops repeats before chunking).
  const asked = new Set(askedIds);
  const { byId, warnings } = indexEntries(asked, answer);
  const listings: Trade2Listing[] = [];
  const missing: ListingId[] = [];
  const archived: ArchivedPosition<Ref>[] = [];
  for (const id of asked) {
    const entry = byId.get(id);
    if (entry === undefined) {
      missing.push(id);
    } else {
      listings.push(entry.listing);
      archived.push({ ref: recordRef, index: entry.index });
    }
  }
  const nulls = answer.result.filter((entry) => entry === null).length;
  const absent = Math.max(0, missing.length - nulls);
  return { listings, missing, absent, warnings, archived };
};
