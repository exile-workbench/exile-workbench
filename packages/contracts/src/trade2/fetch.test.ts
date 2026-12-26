// @layer unit. S1 R8 / AC8: recorded fetch answers pass, a null entry stays in place, and each bad shape fails at its path.
import { describe, expect, it } from 'vitest';
import { runCase } from '../../fixtures/mutate.ts';
import { trade2FetchAnswerCase, trade2ListingCase } from '../../fixtures/trade2-fetch.cases.ts';
import { parseTrade2Fetch } from './fetch.ts';

const listing = (id: string): Readonly<Record<string, unknown>> => ({
  id,
  listing: {
    indexed: '2026-10-16T14:08:57+00:00',
    price: { type: '~b/o', amount: 1, currency: 'divine' },
  },
  item: { identified: true, explicitMods: ['+10 to maximum Life'] },
});

const firstPath = (raw: unknown): unknown => {
  const parsed = parseTrade2Fetch(raw);
  return parsed.ok ? 'parsed' : parsed.error.issues[0]?.path;
};

describe('fetch answer', () => {
  it('r5 and the any, online and securable fetches pass, a null entry parses in place, and deleting id, price.amount as "1", identified as "true" and 11 entries each fail at the mutated path', () => {
    const rows = runCase(trade2FetchAnswerCase);
    expect(rows.filter((row) => !row.passed)).toEqual([]);
    expect(rows.map((row) => row.label)).toEqual([
      'r5',
      'fetch-any',
      'fetch-online',
      'fetch-securable',
      'delete id',
      'price.amount "1"',
      'identified "true"',
      '11 entries',
      'indexed without an offset',
      'price.amount -1',
      'currency upper-case',
      'fee -1',
      'ilvl 1.5',
      'mod line a number',
      'mod object without description',
      'result an object',
      'delete result',
      'delete listing',
      'delete item',
    ]);
    expect(runCase(trade2ListingCase).filter((row) => !row.passed)).toEqual([]);

    expect(parseTrade2Fetch({ result: [listing('a1'), null, listing('b2')] })).toMatchObject({
      ok: true,
      value: { result: [{ id: 'a1' }, null, { id: 'b2' }] },
    });

    const entry = listing('a1');
    const withoutId = Object.fromEntries(Object.entries(entry).filter(([key]) => key !== 'id'));
    expect(firstPath({ result: [withoutId] })).toEqual(['result', 0, 'id']);
    expect(
      firstPath({
        result: [
          { ...entry, listing: { price: { type: '~b/o', amount: '1', currency: 'divine' } } },
        ],
      }),
    ).toEqual(['result', 0, 'listing', 'price', 'amount']);
    expect(firstPath({ result: [{ ...entry, item: { identified: 'true' } }] })).toEqual([
      'result',
      0,
      'item',
      'identified',
    ]);
    expect(firstPath({ result: Array.from({ length: 11 }, () => null) })).toEqual(['result']);
  });

  it('a sparse listing, a string mod line and unknown members at the root, listing and item pass and are kept', () => {
    const raw = {
      result: [
        {
          id: 'a1',
          listing: { method: 'psapi', stash: { name: 'Sale' } },
          item: { explicitMods: ['+10 to maximum Life'], extended: { es: 1 } },
          extra: 1,
        },
      ],
      more: true,
    };
    expect(parseTrade2Fetch(raw)).toEqual({ ok: true, value: raw });
  });

  it('a 200 error body is the trade error, never an empty answer', () => {
    expect(parseTrade2Fetch({ error: { code: 2, message: 'Invalid query' } })).toEqual({
      ok: true,
      value: { kind: 'trade-error-body', code: 2, message: 'Invalid query' },
    });
  });
});
