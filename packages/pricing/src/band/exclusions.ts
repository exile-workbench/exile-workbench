// R36: `excludeListingIds` out of every search's ids and total and out of every fetched page.
import type { ListingId, Trade2Listing } from '@exile-workbench/contracts';
import type { Trade2SearchResult } from '../types.ts';

/**
 * The search with the excluded ids out of its ids and its total less the ones it named
 * (`src/Workers/AgentPricer.cs:434-448`). An excluded id past the returned ids is unknown here and
 * stays in the total. Nothing removed answers the same search.
 */
export const excludeIds = (
  result: Trade2SearchResult,
  ids: readonly ListingId[],
): Trade2SearchResult => {
  const excluded = new Set<string>(ids);
  const kept = result.answer.result.filter((id) => !excluded.has(id));
  const removed = result.answer.result.length - kept.length;
  if (removed === 0) {
    return result;
  }
  const total = result.answer.total === null ? null : Math.max(0, result.answer.total - removed);
  return { ...result, answer: { ...result.answer, result: kept, total } };
};

/** A fetched page without the excluded listings (`AgentPricer.cs:386-394`). */
export const excludePage = (
  listings: readonly Trade2Listing[],
  ids: readonly ListingId[],
): readonly Trade2Listing[] => {
  if (ids.length === 0) {
    return listings;
  }
  const excluded = new Set<string>(ids);
  return listings.filter((listing) => !excluded.has(listing.id));
};
