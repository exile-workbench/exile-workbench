// @layer unit. S12c R10, R12 / AC12, AC15: the ledger rows of the synthetic history answer and the tick line.
import { readFixture } from '@exile-workbench/config/testing';
import {
  CurrencyIdSchema,
  parseJsonText,
  Trade2HistoryAnswerSchema,
  type CurrencyId,
  type Trade2HistoryRecord,
} from '@exile-workbench/contracts';
import type { RateTable } from '@exile-workbench/pricing';
import { describe, expect, it } from 'vitest';
import { ledgerRowsOf, tickLine } from './rows.ts';

const REF = { file: 'trade2-history/2026-10-31.jsonl', offset: 40, length: 819 } as const;

const records = (): readonly Trade2HistoryRecord[] => {
  const text = readFixture('packages/contracts/fixtures/trade2/history/poe1-shape-synthetic.json');
  const json = parseJsonText(text);
  const parsed = Trade2HistoryAnswerSchema.safeParse(json.ok ? json.value : null);
  if (!parsed.success) {
    throw new Error('poe1-shape-synthetic.json does not parse');
  }
  return parsed.data.result;
};

const table = (rates: Readonly<Record<string, number>>): RateTable => ({
  rateOf: (currency: CurrencyId) => rates[currency] ?? null,
  from: { source: 'held', downloadedMs: 1, bodySha256: 'a'.repeat(64) },
});

const rowsOf = (t: RateTable | null) => {
  const out = ledgerRowsOf(records(), REF, t);
  if (!out.ok) {
    throw new Error(out.error);
  }
  return out.value;
};

describe('ledger rows', () => {
  it('3 divine at a divine rate of 120 reads chaos 360 with rate_exalted the table, a currency the table has no rate for reads chaos null and the row kept, and a null table reads both rates null', () => {
    const rows = rowsOf(table({ divine: 120, exalted: 0.5 }));
    expect(rows.map((r) => [r.priceAmount, r.priceCurrency, r.chaosValue])).toEqual([
      [3, 'divine', 360],
      [2, 'chaos', 2],
      [1, 'no-such-currency', null],
    ]);
    expect(rows.map((r) => [r.rateDivine, r.rateExalted])).toEqual([
      [120, 0.5],
      [120, 0.5],
      [120, 0.5],
    ]);
    const bare = rowsOf(null);
    expect(bare.map((r) => [r.rateDivine, r.rateExalted, r.chaosValue])).toEqual([
      [null, null, null],
      [null, null, 2],
      [null, null, null],
    ]);
    expect(CurrencyIdSchema.safeParse('no-such-currency').success).toBe(true);
  });

  it('fetched 3 inserted 2 stamped 1 reads sales-watch tick league=L fetched=3 inserted=2 stamped=1', () => {
    expect(tickLine({ league: 'L', fetched: 3, inserted: 2, stamped: 1 })).toBe(
      'sales-watch tick league=L fetched=3 inserted=2 stamped=1',
    );
  });

  it('sold_at is the record time in epoch ms, item is JSON.stringify of the parsed item, and result_index is the record position', () => {
    const rows = rowsOf(null);
    expect(rows.map((r) => r.soldAt)).toEqual([
      Date.UTC(2026, 8, 1, 12, 0, 0),
      Date.UTC(2026, 8, 1, 12, 30, 0),
      Date.UTC(2026, 8, 1, 13, 0, 0),
    ]);
    expect(rows.map((r) => r.item)).toEqual(records().map((r) => JSON.stringify(r.item)));
    expect(rows.map((r) => [r.resultIndex, r.archive])).toEqual([
      [0, REF],
      [1, REF],
      [2, REF],
    ]);
    const bad = ledgerRowsOf(
      records().map((r) => ({ ...r, item_id: 'a-b' })),
      REF,
      null,
    );
    expect(bad).toEqual({ ok: false, error: 'result.0.item_id is not a listing id' });
  });
});
