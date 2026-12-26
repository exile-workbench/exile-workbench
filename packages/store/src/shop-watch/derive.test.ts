// @layer unit. The my_listing_asks deriver (S12a R15, R35): one row per non-null entry of a shop-watch fetch at 200 and ok, none for any other line.
import { describe, expect, it } from 'vitest';
import { myListingAsksDeriver } from './derive.ts';

const REF = { file: 'trade2-fetch/2026-10-31.jsonl', offset: 4096, length: 2048 } as const;
const TS = 1_792_000_000_000;

const entry = (id: string, price: unknown, indexed?: string): unknown => ({
  id,
  listing: {
    indexed,
    account: { name: 'Placeholder#0001' },
    price,
  },
  item: { name: 'Item' },
});

const record = (over: Record<string, unknown> = {}): unknown => ({
  v: 1,
  id: 'record-1',
  ts: TS,
  kind: 'fetch',
  origin: 'shop-watch-poe2',
  league: 'Rise of the Abyssal',
  queryId: 'Qa1',
  status: 200,
  outcome: 'ok',
  body: JSON.stringify({
    result: [
      entry('a1', { type: '~price', amount: 3, currency: 'exalted' }, '2026-10-31T06:00:00Z'),
      null,
      entry('a2', { type: '~b/o', amount: 1.5, currency: 'divine' }, 'not a date'),
      entry('a3', null),
    ],
  }),
  ...over,
});

describe('my listing asks deriver', () => {
  it('a 200 ok fetch record of origin shop-watch-poe2 with three entries and one null yields three rows with the ref pointer and result_index, an unpriced entry yields NULL amount, currency and price_type, and origin overlay, status 429, outcome timeout, kind search or a null league yield none', () => {
    expect(myListingAsksDeriver.derive(record(), REF)).toEqual([
      {
        league: 'Rise of the Abyssal',
        listing_id: 'a1',
        at_ms: TS,
        account: 'Placeholder#0001',
        amount: 3,
        currency: 'exalted',
        price_type: '~price',
        indexed_at_ms: Date.parse('2026-10-31T06:00:00Z'),
        archive_file: REF.file,
        archive_offset: REF.offset,
        archive_length: REF.length,
        result_index: 0,
      },
      {
        league: 'Rise of the Abyssal',
        listing_id: 'a2',
        at_ms: TS,
        account: 'Placeholder#0001',
        amount: 1.5,
        currency: 'divine',
        price_type: '~b/o',
        indexed_at_ms: null,
        archive_file: REF.file,
        archive_offset: REF.offset,
        archive_length: REF.length,
        result_index: 2,
      },
      {
        league: 'Rise of the Abyssal',
        listing_id: 'a3',
        at_ms: TS,
        account: 'Placeholder#0001',
        amount: null,
        currency: null,
        price_type: null,
        indexed_at_ms: null,
        archive_file: REF.file,
        archive_offset: REF.offset,
        archive_length: REF.length,
        result_index: 3,
      },
    ]);

    for (const over of [
      { origin: 'overlay' },
      { status: 429 },
      { outcome: 'timeout' },
      { kind: 'search' },
      { league: null },
    ]) {
      expect(myListingAsksDeriver.derive(record(over), REF), JSON.stringify(over)).toEqual([]);
    }
    expect(myListingAsksDeriver).toMatchObject({
      table: 'my_listing_asks',
      streams: ['trade2-fetch', 'trade-fetch'],
      lineIndexColumn: 'result_index',
      lookup: ['league', 'listing_id', 'at_ms'],
    });
  });
});
