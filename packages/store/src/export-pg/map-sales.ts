// The merchant_sales mapper (S11 R15, D-S11-8): an old ledger row gives one merchant_sales row pointing at its export line, and a sold stamp's shape.
import { numberOf, textOf, type ExportLine, type Mapped } from './types.ts';

/* eslint-disable @typescript-eslint/naming-convention -- S11 R16: the row types carry their table's column names, bound by name in the import op */
/** Every merchant_sales column (S12c data). */
export type SaleRow = Readonly<{
  league: string;
  listing_id: string;
  sold_at: number;
  price_amount: number;
  price_currency: string;
  chaos_value: number | null;
  rate_divine: number | null;
  rate_exalted: null;
  item: string;
  first_seen: number;
  archive_file: string;
  archive_offset: number;
  archive_length: number;
  result_index: 0;
}>;
/* eslint-enable @typescript-eslint/naming-convention -- the column names end with the row types */

/* eslint-disable @typescript-eslint/naming-convention -- S11 R16: the row types carry their table's column names, bound by name in the import op */
/** Every sold_stamps column (S12c data). */
export type StampRow = Readonly<{
  league: string;
  listing_id: string;
  sold_at: number;
  stamped_at: number;
  evidence: string;
}>;
/* eslint-enable @typescript-eslint/naming-convention -- the column names end with the row types */

/** R15: one old merchant_sales line. A NULL price or item goes raw only, by its fixed reason. */
export const mapSale = (line: ExportLine): Mapped<SaleRow> => {
  const { row, ref } = line;
  const amount = numberOf(row, 'price_amount');
  const currency = textOf(row, 'price_currency');
  const item = textOf(row, 'item');
  if (amount === null) {
    return { kind: 'skip', reason: 'null:price_amount' };
  }
  if (currency === null) {
    return { kind: 'skip', reason: 'null:price_currency' };
  }
  if (item === null) {
    return { kind: 'skip', reason: 'null:item' };
  }
  const league = textOf(row, 'league');
  const listingId = textOf(row, 'listing_id');
  const soldAt = numberOf(row, 'sold_at');
  const firstSeen = numberOf(row, 'first_seen');
  if (league === null || listingId === null || soldAt === null || firstSeen === null) {
    return { kind: 'skip', reason: 'null:key' };
  }
  return {
    kind: 'row',
    rungsStripped: false,
    row: {
      league,
      listing_id: listingId,
      sold_at: soldAt,
      price_amount: amount,
      price_currency: currency,
      chaos_value: numberOf(row, 'chaos_value'),
      rate_divine: numberOf(row, 'divine_chaos'),
      rate_exalted: null,
      item,
      first_seen: firstSeen,
      archive_file: ref.file,
      archive_offset: ref.offset,
      archive_length: ref.length,
      result_index: 0,
    },
  };
};

/** R15: the stamp of a sale the op inserted, stamped at the run's exportedAt with the ledger evidence. */
export const stampOf = (sale: SaleRow, exportedAt: number): StampRow => ({
  league: sale.league,
  listing_id: sale.listing_id,
  sold_at: sale.sold_at,
  stamped_at: exportedAt,
  evidence: JSON.stringify({
    ledger: { amount: sale.price_amount, currency: sale.price_currency },
  }),
});
