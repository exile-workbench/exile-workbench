// @layer unit. S17 R10, AC11: the unique quote by name and base, over tables derived from Currency and small stash bodies.
import { readFixture } from '@exile-workbench/config/testing';
import {
  NinjaExchangeOverviewSchema,
  parseJson,
  type NinjaExchangeOverview,
  type NinjaPriceTable,
  type NinjaStashOverview,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { derivePriceTable } from './derive.ts';
import { uniqueQuote } from './unique-quote.ts';

const CURRENCY = 'packages/pricing/src/ninja/fixtures/poe2-exchange-currency.json';

const currency = (): NinjaExchangeOverview => {
  const parsed = parseJson(readFixture(CURRENCY), NinjaExchangeOverviewSchema, 'Currency');
  if (!parsed.ok) {
    throw new Error('the Currency fixture does not parse');
  }
  return parsed.value;
};

const stash = (lines: NinjaStashOverview['lines']): NinjaStashOverview => ({
  core: { primary: 'divine' },
  lines,
});

const tableOf = (
  weapons: NinjaStashOverview['lines'],
  flasks: NinjaStashOverview['lines'] = [],
): NinjaPriceTable =>
  derivePriceTable({
    bodies: [
      { type: 'Currency', overview: currency() },
      { type: 'UniqueWeapons', overview: stash(weapons) },
      { type: 'UniqueFlasks', overview: stash(flasks) },
    ],
    currencySha256: 'e'.repeat(64),
    tradeTagToRefName: new Map(),
    history: [],
  });

describe('uniqueQuote', () => {
  it('lines at A 7, B 3 and B 5 answer name-only 3 with others 5 for base B, exact 7 for base A, name-only 3 over all for base C, none for an unknown name, and a flask line with variant null exact for its base', () => {
    const table = tableOf(
      [
        { name: 'Rolled', baseType: 'A', primaryValue: 7 },
        { name: 'Rolled', baseType: 'B', primaryValue: 3 },
        { name: 'Rolled', baseType: 'B', primaryValue: 5 },
      ],
      [{ name: "Olroth's Resolve", baseType: 'Ultimate Life Flask', primaryValue: 5 }],
    );
    const divinesOf = (q: ReturnType<typeof uniqueQuote>): unknown =>
      q.match === 'none'
        ? 'none'
        : [q.match, q.line.divines, q.line.variant, q.others.map((o) => o.divines)];

    expect(divinesOf(uniqueQuote(table, { name: 'Rolled', base: 'B' }))).toEqual([
      'name-only',
      3,
      'B',
      [5],
    ]);
    expect(divinesOf(uniqueQuote(table, { name: 'Rolled', base: 'A' }))).toEqual([
      'exact',
      7,
      'A',
      [],
    ]);
    expect(divinesOf(uniqueQuote(table, { name: 'Rolled', base: 'C' }))).toEqual([
      'name-only',
      3,
      'B',
      [5, 7],
    ]);
    expect(uniqueQuote(table, { name: 'Nobody', base: 'B' })).toEqual({ match: 'none' });
    expect(uniqueQuote(table, { name: "Olroth's Resolve", base: 'Ultimate Life Flask' })).toEqual({
      match: 'exact',
      line: {
        type: 'UniqueFlasks',
        variant: null,
        divines: 5,
        chaos: table.uniques["Olroth's Resolve"]?.[0]?.chaos,
        listingCount: null,
        thin: false,
      },
      others: [],
    });
    // Base '' takes every line of the name as of the base.
    expect(divinesOf(uniqueQuote(table, { name: 'Rolled', base: '' }))).toEqual([
      'name-only',
      3,
      'B',
      [5, 7],
    ]);
  });

  it('equal prices keep their overview order (a stable sort)', () => {
    const table = tableOf([
      { name: 'Twin', baseType: 'X', primaryValue: 2 },
      { name: 'Twin', baseType: 'Y', primaryValue: 2 },
    ]);
    const quote = uniqueQuote(table, { name: 'Twin', base: 'Z' });
    expect(quote.match === 'none' ? null : [quote.line.variant, quote.others[0]?.variant]).toEqual([
      'X',
      'Y',
    ]);
  });
});
