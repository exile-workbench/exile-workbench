// R36, R37: which listing is the user's own, and the sentences when their own asks emptied the set.
import type { Trade2Listing } from '@exile-workbench/contracts';

/** R36: own iff the listing's account name is a non-empty name in the list, ordinal. */
export const isMine = (listing: Trade2Listing, ownAccounts: readonly string[]): boolean => {
  const name = listing.listing.account?.name;
  return name !== undefined && name !== '' && ownAccounts.includes(name);
};

type OwnListingsAnswer = {
  /** Both halves count: some asks are own, and own asks are all there were. */
  readonly emptied: boolean;
  /** R37's two warnings, the second naming total, mine and total minus mine. */
  readonly sentences: readonly [string, string];
};

/** R37 (`src/Ladder/Suggest/OwnListings.cs:19-32`) in S4's wording, no pluralisation. */
export const ownListings = (total: number, mine: number): OwnListingsAnswer => ({
  emptied: mine > 0 && total === mine,
  sentences: [
    'only your own listings matched',
    `${String(total)} similar items for sale, ${String(mine)} of them your own, which leaves ${String(total - mine)}: too few for a price`,
  ],
});
