// @layer unit. S11 R14: old my_listings rows map to my_listings rows with their gone stamp.
import { describe, expect, it } from 'vitest';
import { EXCLUDED_SOLD_AT, mapListing } from './map-listings.ts';
import type { OldRow } from './types.ts';

const old = (over: Readonly<Record<string, OldRow[string]>>): OldRow => ({
  listing_id: 'L1',
  league: 'Standard',
  account: 'Seller1#0001',
  item_name: null,
  price_amount: 2,
  first_seen: 1_000,
  last_seen: 2_000,
  sold_at: null,
  raw: null,
  delisted_at: null,
  ...over,
});

const gone = (row: OldRow): readonly unknown[] => {
  const mapped = mapListing(row);
  if (mapped.kind !== 'row') {
    throw new Error(mapped.reason);
  }
  return [mapped.row['gone_at_ms'], mapped.row['gone_kind'], mapped.row['gone_poll_id']];
};

describe('map listings', () => {
  it('listed, sold_at, an excluded sold_at and delisted_at rows map to gone kinds null, vanished, delisted, delisted with gone_poll_id null', () => {
    const excluded = EXCLUDED_SOLD_AT[0];
    expect(excluded).toBe(1_786_477_038_024);
    expect(mapListing(old({}))).toEqual({
      kind: 'row',
      rungsStripped: false,
      row: {
        league: 'Standard',
        listing_id: 'L1',
        account: 'Seller1#0001',
        first_seen_ms: 1_000,
        last_seen_ms: 2_000,
        gone_at_ms: null,
        gone_kind: null,
        gone_poll_id: null,
      },
    });
    expect(gone(old({ sold_at: 3_000 }))).toEqual([3_000, 'vanished', null]);
    expect(gone(old({ sold_at: excluded ?? 0 }))).toEqual([excluded, 'delisted', null]);
    expect(gone(old({ delisted_at: 4_000 }))).toEqual([4_000, 'delisted', null]);
    expect(gone(old({ sold_at: 3_000, delisted_at: 4_000 }))).toEqual([3_000, 'vanished', null]);
    expect(Object.isFrozen(EXCLUDED_SOLD_AT)).toBe(true);
    expect(EXCLUDED_SOLD_AT).toHaveLength(9);
  });
});
