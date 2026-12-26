// @layer unit. S12c R15, R16 / AC18, AC19: the one sold rule and the salesWatch peer over a fake store and a fake shop-watch peer.
import {
  LeagueIdSchema,
  ListingIdSchema,
  type ListingId,
  type Result,
} from '@exile-workbench/contracts';
import type {
  OwnAsk,
  OwnListing,
  SalesWatchStore,
  ShopWatchPeer,
  SoldStamp,
  StoreReadError,
} from '@exile-workbench/store';
import { describe, expect, it } from 'vitest';
import { createSalesWatchPeer, soldOf } from './peer.ts';

const LEAGUE = LeagueIdSchema.parse('Fate of the Vaal');
const id = (n: number): ListingId => ListingIdSchema.parse(n.toString(16).padStart(64, '0'));
const READ_ERROR = { ok: false, error: { code: 'store.read', detail: 'closed' } } as const;

const stampOf = (n: number, soldAt: number): SoldStamp => ({
  listingId: id(n),
  soldAt,
  stampedAt: soldAt + 1,
  sale: { amount: 3, currency: 'divine', chaosValue: 360, item: '{}' },
});

const askAt = (indexedAtMs: number | null): OwnAsk => ({
  atMs: 1,
  amount: 3,
  currency: 'divine',
  priceType: '~price',
  indexedAtMs,
  archive: { file: 'f', offset: 0, length: 1 },
  resultIndex: 0,
});

const listing = (
  n: number,
  ask: OwnAsk | null,
  goneKind: OwnListing['goneKind'] = null,
): OwnListing => ({
  league: LEAGUE,
  listingId: id(n),
  account: 'Seller1#0001',
  firstSeenMs: 1,
  lastSeenMs: 1,
  goneAtMs: goneKind === null ? null : 2,
  goneKind,
  ask,
});

const shopOf = (listings: Result<readonly OwnListing[], StoreReadError>): ShopWatchPeer => ({
  account: () => 'Seller1#0001',
  listings: () => listings,
  lastBaseline: () => null,
});

type StampsRead = Result<readonly SoldStamp[], StoreReadError>;

const storeOf = (
  stamps: StampsRead,
  reads: unknown[] = [],
): Pick<SalesWatchStore, 'newestStamps'> => ({
  newestStamps: (_league, ids) => {
    reads.push(ids);
    return stamps.ok && ids !== null
      ? { ok: true, value: stamps.value.filter((s) => ids.includes(s.listingId)) }
      : stamps;
  },
});

const sold = (n: number, soldAt: number) => ({
  listingId: id(n),
  soldAt,
  amount: 3,
  currency: 'divine',
  chaosValue: 360,
});

describe('sales-watch peer', () => {
  it('a stamp at sold_at 1000 with the newest ask indexed at 2000 answers null, at 900 the stamp with its ledger row, and soldMap answers the same per listing in one store read', () => {
    expect(soldOf(stampOf(1, 1000), askAt(2000))).toBeNull();
    expect(soldOf(stampOf(1, 1000), askAt(900))).toEqual(sold(1, 1000));
    expect(soldOf(stampOf(1, 1000), askAt(1000))).toEqual(sold(1, 1000));
    const reads: unknown[] = [];
    const peer = createSalesWatchPeer({
      store: storeOf({ ok: true, value: [stampOf(1, 1000), stampOf(2, 1000)] }, reads),
      shopWatch: () =>
        shopOf({ ok: true, value: [listing(1, askAt(2000)), listing(2, askAt(900))] }),
    });
    const map = peer.soldMap(LEAGUE);
    expect(map.ok ? [...map.value.entries()] : null).toEqual([[id(2), sold(2, 1000)]]);
    expect(reads).toEqual([null]);
    expect(peer.soldOf(LEAGUE, id(1))).toEqual({ ok: true, value: null });
    expect(peer.soldOf(LEAGUE, id(2))).toEqual({ ok: true, value: sold(2, 1000) });
  });

  it('a listing with S12a vanished gone kind and no sold stamp answers null, and a delisted one too', () => {
    const peer = createSalesWatchPeer({
      store: storeOf({ ok: true, value: [] }),
      shopWatch: () =>
        shopOf({
          ok: true,
          value: [listing(1, askAt(10), 'vanished'), listing(2, askAt(10), 'delisted')],
        }),
    });
    expect(peer.soldOf(LEAGUE, id(1))).toEqual({ ok: true, value: null });
    expect(peer.soldOf(LEAGUE, id(2))).toEqual({ ok: true, value: null });
    const map = peer.soldMap(LEAGUE);
    expect(map.ok ? map.value.size : -1).toBe(0);
  });

  it('a listing sold twice answers the second sale, a null ask or a null indexedAtMs keeps the stamp, and a store or peer read error answers Err', () => {
    // The store answers the newest stamp per listing: the second sale at 5000.
    const twice = createSalesWatchPeer({
      store: storeOf({ ok: true, value: [stampOf(1, 5000)] }),
      shopWatch: () => shopOf({ ok: true, value: [listing(1, askAt(3000))] }),
    });
    expect(twice.soldOf(LEAGUE, id(1))).toEqual({ ok: true, value: sold(1, 5000) });
    expect(soldOf(stampOf(1, 1000), null)).toEqual(sold(1, 1000));
    expect(soldOf(stampOf(1, 1000), askAt(null))).toEqual(sold(1, 1000));
    expect(soldOf(null, askAt(1))).toBeNull();
    const unseen = createSalesWatchPeer({
      store: storeOf({ ok: true, value: [stampOf(7, 1000)] }),
      shopWatch: () => undefined,
    });
    expect(unseen.soldOf(LEAGUE, id(7))).toEqual({ ok: true, value: sold(7, 1000) });
    const storeDown = createSalesWatchPeer({
      store: storeOf(READ_ERROR),
      shopWatch: () => shopOf({ ok: true, value: [] }),
    });
    expect(storeDown.soldMap(LEAGUE)).toEqual(READ_ERROR);
    const peerDown = createSalesWatchPeer({
      store: storeOf({ ok: true, value: [stampOf(1, 1000)] }),
      shopWatch: () => shopOf(READ_ERROR),
    });
    expect(peerDown.soldOf(LEAGUE, id(1))).toEqual(READ_ERROR);
  });
});
