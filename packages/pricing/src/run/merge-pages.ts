// R44a: a fetch stopped by a refusal and its waited resend of the `unasked` ids, joined into one page in
// the order of the ids the walk asked for.
import type { ListingId, Trade2Listing } from '@exile-workbench/contracts';

/** The listings of both pages in the order of `requestedIds`; an id neither page holds is skipped. */
export const mergePages = (
  requestedIds: readonly ListingId[],
  first: readonly Trade2Listing[],
  second: readonly Trade2Listing[],
): Trade2Listing[] => {
  const byId = new Map<ListingId, Trade2Listing>();
  for (const listing of [...second, ...first]) {
    byId.set(listing.id, listing);
  }
  return requestedIds.flatMap((id) => {
    const listing = byId.get(id);
    return listing === undefined ? [] : [listing];
  });
};
