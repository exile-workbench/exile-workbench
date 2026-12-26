// @layer unit. S4 Task 6 (R36, R37 / AC39, AC40): the own-listing predicate and the "only your own listings" sentences.
import { CurrencyIdSchema, ListingIdSchema, type Trade2Listing } from '@exile-workbench/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { RateTable } from '../ninja/types.ts';
import { loadLadderPure } from '../testing/old-pricer/ladder-pure.ts';
import { isMine, ownListings } from './own-listings.ts';
import { summarise } from './summarise.ts';

const FROM = { source: 'held', downloadedMs: 0, bodySha256: '0'.repeat(64) } as const;
const chaosOnly = (): RateTable => ({
  rateOf: (currency) => (currency === 'chaos' ? 1 : null),
  from: FROM,
});
const NOW_MS = 1_791_822_967_601;
const ACCOUNT = 'owner#0001';

const listingOf = (id: string, chaos: number, account: string): Trade2Listing => ({
  id: ListingIdSchema.parse(id),
  listing: {
    indexed: new Date(NOW_MS).toISOString(),
    price: { type: '~price', amount: chaos, currency: CurrencyIdSchema.parse('chaos') },
    account: { name: account },
  },
  item: {},
});

const ownCases = () => {
  const section = loadLadderPure().sections.find((s) => s.section === 'ownListings');
  if (section?.section !== 'ownListings') {
    throw new Error('ladder-pure.json has no ownListings section');
  }
  return section.cases;
};

/** The three numbers a message names: total, mine and total minus mine. */
const numbersOf = (message: string): number[] => {
  const numbers = [...message.matchAll(/\d+/gu)].map(([digits]) => Number(digits));
  if (numbers.length !== 3) {
    throw new Error(`not an own-listings message: ${message}`);
  }
  return numbers;
};

describe('isMine', () => {
  it('matches a non-empty account name ordinally and nothing for an absent or empty one', () => {
    const own = listingOf('a', 1, ACCOUNT);
    expect(isMine(own, [ACCOUNT])).toBe(true);
    expect(isMine(own, ['OWNER#0001'])).toBe(false);
    expect(isMine(own, [])).toBe(false);
    expect(isMine(listingOf('b', 1, ''), [''])).toBe(false);
  });
});

describe('isMine over the listed accounts', () => {
  const ALT = 'alt#0002';

  it('every listed account is own, matched exactly, and an empty list or an empty name excludes nothing', () => {
    expect(isMine(listingOf('a', 1, ACCOUNT), [ACCOUNT, ALT])).toBe(true);
    expect(isMine(listingOf('b', 1, ALT), [ACCOUNT, ALT])).toBe(true);
    expect(isMine(listingOf('c', 1, 'stranger#0003'), [ACCOUNT, ALT])).toBe(false);
    expect(isMine(listingOf('d', 1, 'ALT#0002'), [ACCOUNT, ALT])).toBe(false);
    expect(isMine(listingOf('e', 1, ACCOUNT), [])).toBe(false);
    expect(isMine(listingOf('f', 1, ''), ['', ACCOUNT])).toBe(false);
  });

  it('asks of two listed accounts both leave the band and both count in droppedMine', () => {
    const page = [
      listingOf('own', 1, ACCOUNT),
      listingOf('alt', 2, ALT),
      ...[10, 11, 12, 13, 14].map((chaos, i) => listingOf(`s${String(i)}`, chaos, `s${String(i)}`)),
    ];
    const ctx = { nowMs: NOW_MS, rates: chaosOnly(), ownAccounts: [ACCOUNT, ALT] };
    const withOwn = summarise(page, ctx);
    const withoutOwn = summarise(page.slice(2), ctx);
    expect(withOwn.droppedMine).toBe(2);
    expect(withOwn.band).toEqual(withoutOwn.band);
    expect(withOwn.kept.map((k) => k.id)).toEqual(withoutOwn.kept.map((k) => k.id));
  });
});

describe('own listings', () => {
  it('a page summarised with and without its own listings has an equal band, droppedMine counts them and an empty account name leaves an empty-name listing a comparable', () => {
    const ask = fc.record({
      chaos: fc.integer({ min: 1, max: 10_000 }),
      own: fc.boolean(),
    });
    fc.assert(
      fc.property(fc.array(ask, { minLength: 1, maxLength: 40 }), (asks) => {
        const page = asks.map((a, i) =>
          listingOf(`id${String(i)}`, a.chaos, a.own ? ACCOUNT : `stranger${String(i)}`),
        );
        const strangers = page.filter((listing) => !isMine(listing, [ACCOUNT]));
        const ctx = { nowMs: NOW_MS, rates: chaosOnly(), ownAccounts: [ACCOUNT] };
        const withOwn = summarise(page, ctx);
        const withoutOwn = summarise(strangers, ctx);
        expect(withOwn.band).toEqual(withoutOwn.band);
        expect(withOwn.comparables).toBe(withoutOwn.comparables);
        expect(withOwn.droppedMine).toBe(asks.filter((a) => a.own).length);
        expect(withoutOwn.droppedMine).toBe(0);
      }),
    );

    const emptyName = listingOf('empty', 5, '');
    expect(isMine(emptyName, [''])).toBe(false);
    const summary = summarise([emptyName], {
      nowMs: NOW_MS,
      rates: chaosOnly(),
      ownAccounts: [''],
    });
    expect(summary.droppedMine).toBe(0);
    expect(summary.kept.map((k) => k.id)).toEqual(['empty']);
  });
});

describe('ownListings fixture', () => {
  it('the 8 cases of ladder-pure.json answer the emptied verdict and the three numbers of the message', () => {
    const cases = ownCases();
    expect(cases).toHaveLength(8);
    for (const c of cases) {
      const answer = ownListings(c.total, c.mine);
      expect({ name: c.name, emptied: answer.emptied }).toEqual({
        name: c.name,
        emptied: c.emptied,
      });
      const [onlyOwn, message] = answer.sentences;
      expect(onlyOwn).toBe('only your own listings matched');
      expect(numbersOf(message)).toEqual(numbersOf(c.message));
      expect(message).toBe(
        `${String(c.total)} similar items for sale, ${String(c.mine)} of them your own, which leaves ${String(c.total - c.mine)}: too few for a price`,
      );
    }
  });
});
