// @layer unit. S11 R15: old merchant_sales rows map to merchant_sales rows pointing at their line, and a sold stamp's shape.
import { describe, expect, it } from 'vitest';
import { mapSale, stampOf, type SaleRow } from './map-sales.ts';
import type { ExportLine, OldRow } from './types.ts';

const REF = {
  file: 'export-pg/merchant_sales/2026-10-31.jsonl',
  offset: 120,
  length: 300,
} as const;
const line = (over: Readonly<Record<string, OldRow[string]>>): ExportLine => ({
  ref: REF,
  row: {
    id: 4,
    league: 'Standard',
    listing_id: 'L9',
    sold_at: 5_000,
    price_amount: 1.5,
    price_currency: 'divine',
    chaos_value: 300,
    divine_chaos: 200,
    item: '{"name":"Blood Loop"}',
    first_seen: 4_000,
    ...over,
  },
});

describe('map sales', () => {
  it("a full row maps with rate_divine from divine_chaos, rate_exalted null, result_index 0 and the line's pointer, and a null price_amount, price_currency or item is skipped by reason", () => {
    const mapped = mapSale(line({}));
    const row: SaleRow = {
      league: 'Standard',
      listing_id: 'L9',
      sold_at: 5_000,
      price_amount: 1.5,
      price_currency: 'divine',
      chaos_value: 300,
      rate_divine: 200,
      rate_exalted: null,
      item: '{"name":"Blood Loop"}',
      first_seen: 4_000,
      archive_file: REF.file,
      archive_offset: 120,
      archive_length: 300,
      result_index: 0,
    };
    expect(mapped).toEqual({ kind: 'row', rungsStripped: false, row });
    expect(stampOf(row, 9_000)).toEqual({
      league: 'Standard',
      listing_id: 'L9',
      sold_at: 5_000,
      stamped_at: 9_000,
      evidence: '{"ledger":{"amount":1.5,"currency":"divine"}}',
    });
    expect(
      [line({ price_amount: null }), line({ price_currency: null }), line({ item: null })].map(
        (l) => mapSale(l),
      ),
    ).toEqual([
      { kind: 'skip', reason: 'null:price_amount' },
      { kind: 'skip', reason: 'null:price_currency' },
      { kind: 'skip', reason: 'null:item' },
    ]);
  });
});
