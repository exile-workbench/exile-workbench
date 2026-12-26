// The ledger rows and the tick line (S12c R10, R12): each history record as a merchant_sales row with the rates of the
// table read once at the tick, its chaos value through S8's chaosValueOf, the one owner of conversion (gap G3).
import {
  CurrencyIdSchema,
  ListingIdSchema,
  type Result,
  type Trade2HistoryRecord,
} from '@exile-workbench/contracts';
import { chaosValueOf, type RateTable } from '@exile-workbench/pricing';
import type { ArchiveRef, LedgerRow } from '@exile-workbench/store';

/**
 * Each record in answer order: its index is its `result_index` (R14). A currency the ids refuse converts to null.
 * An `item_id` that is no listing id refuses the whole answer as a shape (R1's whole-answer rule), naming its index.
 */
export const ledgerRowsOf = (
  records: readonly Trade2HistoryRecord[],
  archive: ArchiveRef,
  table: RateTable | null,
): Result<LedgerRow[], string> => {
  const rateDivine = table?.rateOf(CurrencyIdSchema.parse('divine')) ?? null;
  const rateExalted = table?.rateOf(CurrencyIdSchema.parse('exalted')) ?? null;
  const rows: LedgerRow[] = [];
  for (const [index, record] of records.entries()) {
    const listingId = ListingIdSchema.safeParse(record.item_id);
    if (!listingId.success) {
      return { ok: false, error: `result.${String(index)}.item_id is not a listing id` };
    }
    const currency = CurrencyIdSchema.safeParse(record.price.currency);
    rows.push({
      listingId: listingId.data,
      soldAt: Date.parse(record.time),
      priceAmount: record.price.amount,
      priceCurrency: record.price.currency,
      chaosValue: currency.success ? chaosValueOf(record.price.amount, currency.data, table) : null,
      rateDivine,
      rateExalted,
      // D-S12cP-3: the parsed object as compact JSON, the form GGG serves.
      item: JSON.stringify(record.item),
      archive,
      resultIndex: index,
    });
  }
  return { ok: true, value: rows };
};

/** R12: the tick's one line, logged after the write commits. */
export const tickLine = (t: {
  readonly league: string;
  readonly fetched: number;
  readonly inserted: number;
  readonly stamped: number;
}): string =>
  `sales-watch tick league=${t.league} fetched=${String(t.fetched)} inserted=${String(t.inserted)} stamped=${String(t.stamped)}`;
