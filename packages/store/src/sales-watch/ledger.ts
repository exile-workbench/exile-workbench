// The sales ledger op (S12c R10, R11): one SqlOp, run inside the writer's transaction, so the merchant_sales rows and
// the sold_stamps they rest on commit or roll back together. A stamp is written only for a key this insert added.
import { z } from 'zod';
import type { SqlOp } from '../writer/ops.ts';
import { allOf, insertLedgerQuery, insertStampsQuery, runOf } from './statements.ts';
import type { SalesWrite, SalesWriteResult } from './types.ts';

const OP_OVERHEAD_BYTES = 64;

const InsertedSchema = z.array(z.object({ listing_id: z.string(), sold_at: z.number() }));

const keyOf = (listingId: string, soldAt: number): string => `${listingId}\u0000${String(soldAt)}`;

/** The rows as the bound JSON array the insert reads with `json_each`. */
const rowsJsonOf = (write: SalesWrite): string =>
  JSON.stringify(
    write.rows.map((row) => ({
      listingId: row.listingId,
      soldAt: row.soldAt,
      priceAmount: row.priceAmount,
      priceCurrency: row.priceCurrency,
      chaosValue: row.chaosValue,
      rateDivine: row.rateDivine,
      rateExalted: row.rateExalted,
      item: row.item,
      archiveFile: row.archive.file,
      archiveOffset: row.archive.offset,
      archiveLength: row.archive.length,
      resultIndex: row.resultIndex,
    })),
  );

/** The op and, after it ran, how many rows it inserted and stamped. */
export const salesOp = (write: SalesWrite): SqlOp & { readonly result: () => SalesWriteResult } => {
  const state = { inserted: 0, stamped: 0 };
  const rowsJson = rowsJsonOf(write);
  const byKey = new Map(write.rows.map((row) => [keyOf(row.listingId, row.soldAt), row]));
  return {
    kind: 'merchant_sales',
    bytes: Buffer.byteLength(rowsJson, 'utf8') + OP_OVERHEAD_BYTES,
    row: { league: write.league, rows: write.rows.length, own: write.ownIds.size },
    run: (db) => {
      state.inserted = 0;
      state.stamped = 0;
      const inserted = InsertedSchema.parse(
        allOf(
          db,
          insertLedgerQuery({ league: write.league, firstSeen: write.firstSeen, rowsJson }),
        ),
      );
      const stamps = inserted.flatMap((key) => {
        const row = byKey.get(keyOf(key.listing_id, key.sold_at));
        return row !== undefined && write.ownIds.has(row.listingId)
          ? [
              {
                listingId: row.listingId,
                soldAt: row.soldAt,
                amount: row.priceAmount,
                currency: row.priceCurrency,
              },
            ]
          : [];
      });
      if (stamps.length > 0) {
        runOf(
          db,
          insertStampsQuery({
            league: write.league,
            stampedAt: write.stampedAt,
            keysJson: JSON.stringify(stamps),
          }),
        );
      }
      state.inserted = inserted.length;
      state.stamped = stamps.length;
    },
    result: () => ({ inserted: state.inserted, stamped: state.stamped }),
  };
};
