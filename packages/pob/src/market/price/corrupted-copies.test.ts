// @layer unit. Which copies a unique's price is of: poe.ninja's line of the ones that are not corrupted, what the corrupted ones ask beside it, and a corrupted item priced by its own kind.
import { DivineSchema, MoneySchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { recordedPrice, refusal, type FakeMarket } from '../market.testkit.ts';
import type { FoundListing, ItemPrice } from '../types.ts';
import { priceText } from './answer.ts';
import { corruptedAmong, uniqueInText, uniqueOfListing } from './corrupted-copies.ts';
import { namedItemPrice, wornItems } from './build-items.ts';
import { priceHandle, priceOne } from './one-item.ts';
import {
  corruptedFrom,
  headhunter,
  itemOf,
  list,
  listVariant,
  NOW_MS,
  priceDesk,
  stored,
} from './price.testkit.ts';

const copyOf = (...last: readonly string[]): string =>
  [
    ...['Item Class: Quarterstaves', 'Rarity: Unique', 'Pillar of the Caged God'],
    ...['Runemastered Long Quarterstaff', '--------', 'Item Level: 80', ...last],
  ].join('\r\n');

const desk = (known: Readonly<Record<string, number>> = { Headhunter: 0.8 }) => {
  const made = priceDesk();
  list(made.market, known);
  made.market.itemFilters.standing(() => ({ ok: true, game: 'poe2', stats: [], unmapped: [] }));
  return made;
};

const queriesOf = (market: FakeMarket): readonly unknown[] =>
  market.search.asked().map(({ query }) => query);

const said = (price: ItemPrice): string => priceText(price, NOW_MS);

describe('a unique priced by its name', () => {
  it('says its price is of copies that are not corrupted, and names what the corrupted ones ask', async () => {
    const { market, asker, desk: at, signal } = desk();
    market.search.next(corruptedFrom([1, 1, 2], 709));

    const price = await priceOne({ kind: 'item', item: headhunter() }, at, signal);

    expect(said(price)).toMatch(
      /^0\.8 divine \(640 exalted\); sure; of copies that are not corrupted; corrupted copies from 1 chaos, 0\.1 divine \(709 listed\); source: poe\.ninja/u,
    );
    expect(queriesOf(market)).toMatchObject([
      {
        query: {
          ...{ name: 'Headhunter', type: 'Heavy Belt', status: { option: 'securable' } },
          filters: {
            misc_filters: {
              filters: { corrupted: { option: 'true' }, mirrored: { option: 'false' } },
            },
          },
        },
        sort: { price: 'asc' },
      },
    ]);
    expect(asker.spend().searches).toBe(1);
  });

  it.each([
    ['none are listed', corruptedFrom([]), 'no corrupted copy is listed'],
    [
      'the site refused',
      refusal('part-off'),
      "what corrupted copies ask is not known: the daemon's part trade is off",
    ],
  ])('says so when %s', async (_, answer, words) => {
    const { market, desk: at, signal } = desk();
    market.search.next(answer);

    const price = await priceOne({ kind: 'item', item: headhunter() }, at, signal);

    expect(price).toMatchObject({ kind: 'priced', divine: 0.8 });
    expect(said(price)).toContain(words);
  });

  it('by a line that is of corrupted copies says that, and asks the site nothing', async () => {
    const { market, desk: at, signal } = desk();
    list(market, { Headhunter: 437 }, ['Headhunter']);

    const price = await priceOne({ kind: 'item', item: headhunter() }, at, signal);

    expect(said(price)).toMatch(/^437 divine .*; sure; of corrupted copies; source: poe\.ninja/u);
    expect(market.calls().search).toBe(0);
  });

  it('of PoE1 is priced as before: no search, no word of corruption', async () => {
    const { market, desk: at, signal } = priceDesk('poe1');
    listVariant(market, 'Gavel');
    const mjolner = itemOf([], { name: 'Mjolner', base: 'Gavel', rarity: 'UNIQUE' });

    const price = await priceOne({ kind: 'item', item: mjolner }, at, signal);

    expect(price).not.toHaveProperty('copies');
    expect(market.calls().search).toBe(0);
    // Its line does not say which copies it is of, so a corrupted one in a build is only told of.
    const [worn] = wornItems([{ ...mjolner, states: ['corrupted'] }]);
    expect(worn === undefined ? null : namedItemPrice(worn, price)).toMatchObject({
      warnings: ['it is corrupted, and a price by name does not look at that'],
    });
  });
});

describe('a corrupted unique', () => {
  const corrupted = { ...headhunter(), states: ['corrupted'] } as const;

  it('has the price of its own search, which the price check holds to corrupted copies, not the one of the others', async () => {
    const { market, desk: at, signal } = desk();

    const price = await priceOne({ kind: 'item', item: corrupted }, at, signal);

    expect(price).toMatchObject({ source: { kind: 'trade' }, copies: { of: 'corrupted' } });
    expect(said(price)).toContain('; sure; of corrupted copies; source: trade');
    expect(market.itemCopy.asked()).toMatchObject([{ item: { states: ['corrupted'] } }]);
    expect(market.calls().search).toBe(0);
  });

  it('nothing comparable is listed for has the price of the cheapest corrupted copy, as a guess', async () => {
    const { market, desk: at, signal } = desk();
    market.price.next(recordedPrice('poe2', 'noMarket'));
    market.search.next(corruptedFrom([2, 1, 4], 30));

    const price = await priceOne({ kind: 'item', item: corrupted }, at, signal);

    expect(price).toMatchObject({
      ...{ kind: 'priced', divine: 0.1, copies: { of: 'corrupted' } },
      source: { kind: 'trade', asks: 3, band: { low: 0.1, high: 0.4 } },
      certainty: { kind: 'guess', match: 'any-roll' },
    });
  });

  it('with none listed at all has no price, and does not take the one of the others', async () => {
    const { market, desk: at, signal } = desk();
    market.price.next(recordedPrice('poe2', 'noMarket'));
    market.search.next(corruptedFrom([]));

    const price = await priceOne({ kind: 'item', item: corrupted }, at, signal);

    expect(price).toEqual({
      kind: 'not-priced',
      code: 'no-market',
      text: 'no corrupted copy is listed for an instant buyout',
    });
  });

  it('by its text is priced by its own kind too, one that is not by the price check with the other kind beside', async () => {
    const asked = async (itemText: string) => {
      const { market, desk: at, signal } = desk();
      market.search.standing(() => corruptedFrom([1]));
      const price = await priceOne({ kind: 'text', itemText }, at, signal);
      return { price, looks: market.calls().search };
    };

    const corruptedOne = await asked(copyOf('--------', 'Corrupted'));
    const other = await asked(copyOf());

    expect(corruptedOne.price).toMatchObject({
      source: { kind: 'trade' },
      copies: { of: 'corrupted' },
    });
    expect(other.price).toMatchObject({
      source: { kind: 'trade' },
      copies: { of: 'not-corrupted', corrupted: { kind: 'listed', listed: 1 } },
    });
    expect([corruptedOne.looks, other.looks]).toEqual([0, 1]);
  });

  it('by its handle leaves its own listing out', async () => {
    const { market, desk: at, signal } = desk();
    market.price.next(recordedPrice('poe2', 'noMarket'));
    market.search.next(corruptedFrom([1, 3]));
    const listing = {
      ...stored(),
      ...corruptedFrom([1]).listings.map(({ id: listingId }) => ({ listingId }))[0],
      item: { rarity: 'Unique', name: 'Headhunter', typeLine: 'Heavy Belt', corrupted: true },
    };

    const { others } = await priceHandle(listing, at, signal);

    expect(others).toMatchObject({ kind: 'priced', divine: 0.3 });
  });
});

describe('a unique whose other copies have no market', () => {
  it('still names what the corrupted ones ask', async () => {
    const { market, desk: at, signal } = desk();
    market.price.next(recordedPrice('poe2', 'noMarket'));
    market.search.next(corruptedFrom([1], 12));

    const price = await priceOne({ kind: 'text', itemText: copyOf() }, at, signal);

    expect(said(price)).toContain(
      'of copies that are not corrupted; corrupted copies from 1 chaos, 0.1 divine (12 listed)',
    );
  });
});

describe('the reading of a unique', () => {
  it.each([
    ['a clean copy', copyOf(), false],
    ['a corrupted copy', copyOf('--------', 'Corrupted'), true],
    ['one corrupted twice', copyOf('--------', 'Twice Corrupted'), true],
    ['a line that only speaks of it', copyOf('Corrupted Blood cannot be inflicted on you'), false],
  ])('%s', (_, text, corrupted) => {
    expect(uniqueInText(text, 'poe2')).toEqual({
      ...{ name: 'Pillar of the Caged God', base: 'Runemastered Long Quarterstaff', corrupted },
    });
    expect(uniqueInText(text, 'poe1')).toBeNull();
  });

  it('of an unidentified copy or of a listing that is no unique names none', () => {
    const unidentified = 'Rarity: Unique\nHeavy Belt\n--------\nUnidentified';

    expect(uniqueInText(unidentified, 'poe2')).toBeNull();
    expect(uniqueOfListing(stored())).toBeNull();
  });
});

describe('a search that took both kinds of copies', () => {
  const CLEAN = { corrupted: false } as const;
  const CORRUPTED = { corrupted: true } as const;
  const at = (chaos: number, { corrupted }: { readonly corrupted: boolean }): FoundListing => ({
    ...{ id: stored().listingId, listedAt: null, item: { corrupted } },
    price: {
      kind: 'comparable',
      asked: MoneySchema.parse({ amount: chaos, currency: 'chaos' }),
      divine: DivineSchema.parse(chaos / 10),
    },
  });

  it('holds what the corrupted ones ask, or that none was among the ones read', () => {
    expect(
      corruptedAmong({ listings: [at(1, CLEAN), at(3, CORRUPTED), at(2, CORRUPTED)] }),
    ).toMatchObject({
      ...{ kind: 'listed', listed: null, cheapest: { divine: 0.2 } },
    });
    expect(corruptedAmong({ listings: [at(1, CLEAN), at(2, CLEAN)] })).toEqual({
      kind: 'none',
      among: 2,
    });
  });
});
