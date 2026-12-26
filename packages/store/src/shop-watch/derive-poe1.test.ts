// @layer unit. S28 R3, AC4: the my_listing_asks deriver over the PoE1 shop walk's fetch lines of trade-fetch.
import { describe, expect, it } from 'vitest';
import { myListingAsksDeriver } from './derive.ts';

const REF = { file: 'trade-fetch/2026-11-30.jsonl', offset: 128, length: 512 } as const;
const TS = 1_796_000_000_000;

const record = (origin: string): unknown => ({
  v: 1,
  id: 'record-1',
  ts: TS,
  kind: 'fetch',
  game: 'poe1',
  origin,
  league: 'Mercenaries',
  queryId: 'Qa1',
  status: 200,
  outcome: 'ok',
  body: JSON.stringify({
    result: ['a1', 'a2'].map((id) => ({
      id,
      listing: {
        indexed: '2026-11-30T06:00:00Z',
        account: { name: 'Placeholder#0001' },
        price: { type: '~price', amount: 3, currency: 'chaos' },
      },
      item: { name: 'Item' },
    })),
  }),
});

describe('my_listing_asks poe1', () => {
  it('a fetch line of origin shop-watch-poe1 in trade-fetch gives one ask row per entry, and a line of any other origin none', () => {
    expect(myListingAsksDeriver.streams).toContain('trade-fetch');
    expect(
      myListingAsksDeriver
        .derive(record('shop-watch-poe1'), REF)
        .map((row) => [
          row.league,
          row.listing_id,
          row.currency,
          row.archive_file,
          row.result_index,
        ]),
    ).toEqual([
      ['Mercenaries', 'a1', 'chaos', REF.file, 0],
      ['Mercenaries', 'a2', 'chaos', REF.file, 1],
    ]);
    for (const origin of ['market-watch-poe1', 'sales-watch-poe1', 'price', 'shop-watch']) {
      expect(myListingAsksDeriver.derive(record(origin), REF), origin).toEqual([]);
    }
  });
});
