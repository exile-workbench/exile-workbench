// The my_listings mapper (S11 R14, D-S11-7): an old sighting row gives one my_listings row, its old sold or delisted stamp the gone columns.
import { numberOf, textOf, type Mapped, type OldRow } from './types.ts';

/* eslint-disable @typescript-eslint/naming-convention -- S11 R16: the row types carry their table's column names, bound by name in the import op */
/** Every my_listings column (S12a data). */
export type MyListingRow = Readonly<{
  league: string;
  listing_id: string;
  account: string;
  first_seen_ms: number;
  last_seen_ms: number;
  gone_at_ms: number | null;
  gone_kind: 'vanished' | 'delisted' | null;
  gone_poll_id: null;
}>;
/* eslint-enable @typescript-eslint/naming-convention -- the column names end with the row types */

/** old: Store/Pg/SoldStampExclusions.cs:14-25, the sold_at stamps an audit proved not to be sales. */
export const EXCLUDED_SOLD_AT: readonly number[] = Object.freeze([
  1_786_477_038_024, 1_787_346_899_103, 1_787_685_740_220, 1_786_319_802_510, 1_788_270_728_853,
  1_788_272_952_376, 1_788_282_638_568, 1_788_345_366_070, 1_788_372_120_997,
]);

const goneOf = (row: OldRow): Pick<MyListingRow, 'gone_at_ms' | 'gone_kind'> => {
  const sold = numberOf(row, 'sold_at');
  if (sold !== null) {
    return {
      gone_at_ms: sold,
      gone_kind: EXCLUDED_SOLD_AT.includes(sold) ? 'delisted' : 'vanished',
    };
  }
  const delisted = numberOf(row, 'delisted_at');
  return delisted === null
    ? { gone_at_ms: null, gone_kind: null }
    : { gone_at_ms: delisted, gone_kind: 'delisted' };
};

/** R14: one old my_listings row. A missing key or sighting column is a skip naming it. */
export const mapListing = (row: OldRow): Mapped<MyListingRow> => {
  const league = textOf(row, 'league');
  const listingId = textOf(row, 'listing_id');
  const account = textOf(row, 'account');
  const first = numberOf(row, 'first_seen');
  const last = numberOf(row, 'last_seen');
  if (
    league === null ||
    listingId === null ||
    account === null ||
    first === null ||
    last === null
  ) {
    return { kind: 'skip', reason: 'null:key' };
  }
  return {
    kind: 'row',
    rungsStripped: false,
    row: {
      league,
      listing_id: listingId,
      account,
      first_seen_ms: first,
      last_seen_ms: last,
      ...goneOf(row),
      gone_poll_id: null,
    },
  };
};
