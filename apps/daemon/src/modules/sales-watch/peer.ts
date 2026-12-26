// The salesWatch peer and the one sold rule (S12c R15, R16): a listing is sold by its newest sold stamp unless its newest
// ask was indexed after that sale (a relist). S12a's vanished or delisted stamp is never read here: a vanish is no sale.
import type { LeagueId, ListingId, Result } from '@exile-workbench/contracts';
import type {
  OwnAsk,
  SalesWatchPeer,
  SalesWatchStore,
  ShopWatchPeer,
  Sold,
  SoldStamp,
  StoreReadError,
} from '@exile-workbench/store';

/** R15: the stamp's sale, or null when there is none or the newest ask was indexed after it. */
export const soldOf = (stamp: SoldStamp | null, ask: OwnAsk | null): Sold | null => {
  if (stamp === null) {
    return null;
  }
  const indexed = ask?.indexedAtMs;
  if (typeof indexed === 'number' && indexed > stamp.soldAt) {
    return null;
  }
  return {
    listingId: stamp.listingId,
    soldAt: stamp.soldAt,
    amount: stamp.sale.amount,
    currency: stamp.sale.currency,
    chaosValue: stamp.sale.chaosValue,
  };
};

export type SalesWatchPeerDeps = {
  readonly store: Pick<SalesWatchStore, 'newestStamps'>;
  readonly shopWatch: () => ShopWatchPeer | undefined;
};

// A listing shop-watch never saw keeps its stamp (ask null), and an absent shop-watch peer reads no asks.
const asksOf = (
  shopWatch: ShopWatchPeer | undefined,
  league: LeagueId,
): Result<ReadonlyMap<ListingId, OwnAsk | null>, StoreReadError> => {
  if (shopWatch === undefined) {
    return { ok: true, value: new Map() };
  }
  const listings = shopWatch.listings(league, { gone: true });
  return listings.ok
    ? { ok: true, value: new Map(listings.value.map((l) => [l.listingId, l.ask])) }
    : listings;
};

const soldMapOf = (
  stamps: readonly SoldStamp[],
  asks: ReadonlyMap<ListingId, OwnAsk | null>,
): ReadonlyMap<ListingId, Sold> =>
  new Map(
    stamps.flatMap((stamp) => {
      const sold = soldOf(stamp, asks.get(stamp.listingId) ?? null);
      return sold === null ? [] : [[stamp.listingId, sold] as const];
    }),
  );

export const createSalesWatchPeer = (deps: SalesWatchPeerDeps): SalesWatchPeer => {
  const read = (
    league: LeagueId,
    ids: readonly ListingId[] | null,
  ): Result<ReadonlyMap<ListingId, Sold>, StoreReadError> => {
    const stamps = deps.store.newestStamps(league, ids);
    if (!stamps.ok) {
      return stamps;
    }
    const asks = asksOf(deps.shopWatch(), league);
    return asks.ok ? { ok: true, value: soldMapOf(stamps.value, asks.value) } : asks;
  };
  return {
    soldOf: (league, listingId) => {
      const map = read(league, [listingId]);
      return map.ok ? { ok: true, value: map.value.get(listingId) ?? null } : map;
    },
    soldMap: (league) => read(league, null),
  };
};
