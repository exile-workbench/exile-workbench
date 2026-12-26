// @layer unit. S4 Task 5 (R25-R30 / AC28-AC31): conversion, the MAD filter, band, mode, freshness and tau*.
import {
  CurrencyIdSchema,
  ListingIdSchema,
  Trade2ListingSchema,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { RateTable } from '../ninja/types.ts';
import { median } from '../numbers/robust.ts';
import { loadD35 } from '../testing/old-pricer/d35.ts';
import { loadSummarise } from '../testing/old-pricer/summarise.ts';
import { loadSummariseInputs } from '../testing/old-pricer/summarise-inputs.ts';
import { summarise, type Summary } from './summarise.ts';

const FROM = { source: 'held', downloadedMs: 0, bodySha256: '0'.repeat(64) } as const;

const tableOf = (rates: Readonly<Record<string, number>>): RateTable => {
  const byCurrency = new Map(Object.entries(rates));
  return { rateOf: (currency) => byCurrency.get(currency) ?? null, from: FROM };
};

type Ask = {
  readonly id: string;
  readonly amount: number;
  readonly currency: string;
  readonly indexed?: string;
  readonly account?: string;
};

const listingOf = (ask: Ask): Trade2Listing => ({
  id: ListingIdSchema.parse(ask.id),
  listing: {
    ...(ask.indexed === undefined ? {} : { indexed: ask.indexed }),
    price: { type: '~price', amount: ask.amount, currency: CurrencyIdSchema.parse(ask.currency) },
    ...(ask.account === undefined ? {} : { account: { name: ask.account } }),
  },
  item: {},
});

const ascending = (values: readonly number[]): number[] => values.toSorted((a, b) => a - b);

/** The fields summarise.json pins, in its own names. */
const pinned = (s: Summary) => ({
  status: s.status,
  band: s.band,
  mode: s.mode,
  medianChaos: s.median,
  priceFixing: s.priceFixing,
  outliersRemoved: s.outliersRemoved,
  comparables: s.comparables,
  freshCount: s.freshCount,
  stale: s.stale,
  keptIds: s.kept.map((a) => a.id),
  keptChaos: s.kept.map((a) => a.chaos),
  rejectedIds: s.rejected.map((a) => a.id),
});

describe('chaos conversion', () => {
  it('a rate table that throws on chaos still converts chaos asks at face value and an ask in an unpriced orb is absent from kept and rejected and named once in the warning by currency in ordinal order', () => {
    const rates: RateTable = {
      rateOf: (currency) => {
        if (currency === 'chaos') {
          throw new Error('chaos must never reach the rate table');
        }
        return currency === 'divine' ? 100 : null;
      },
      from: FROM,
    };
    const asks: Ask[] = [
      { id: 'c1', amount: 10, currency: 'chaos' },
      { id: 'c2', amount: 11, currency: 'chaos' },
      { id: 'c3', amount: 12, currency: 'chaos' },
      { id: 'c4', amount: 13, currency: 'chaos' },
      { id: 'd1', amount: 0.12, currency: 'divine' },
      { id: 'x1', amount: 2, currency: 'exalted' },
      { id: 'x2', amount: 3, currency: 'exalted' },
      { id: 'h1', amount: 1, currency: 'orb-z' },
      { id: 'a1', amount: 1, currency: 'annul' },
      { id: 'z1', amount: 1, currency: 'orba' },
      { id: 'mine', amount: 1, currency: 'annul', account: 'Seller#0001' },
    ];
    const s = summarise(asks.map(listingOf), { nowMs: 0, rates, ownAccounts: ['Seller#0001'] });
    expect(s.kept.map((a) => a.chaos).slice(0, 4)).toStrictEqual([10, 11, 12, 13]);
    const seen = [...s.kept, ...s.rejected].map((a) => a.id);
    expect(seen).toHaveLength(5);
    for (const unpriced of ['x1', 'x2', 'h1', 'a1', 'z1', 'mine']) {
      expect(seen).not.toContain(unpriced);
    }
    expect(s.droppedMine).toBe(1);
    // Undated asks are never fresh: the page is stale too (R29).
    expect(s.warnings).toStrictEqual([
      'listings left out because poe.ninja has no rate for their currency: 5, in annul (1), exalted (2), orb-z (1), orba (1)',
      'Listing age unknown: none of the 5 similar items has a readable date, so none is proven old. They are still for sale, so expect no more than this. The cheapest asks 10 chaos. How fast it sells is not known.',
    ]);
  });

  it('a page where every ask converts carries no warning', () => {
    const asks = [1, 2, 3].map((amount) =>
      listingOf({ id: `L${String(amount)}`, amount, currency: 'chaos' }),
    );
    expect(summarise(asks, { nowMs: 0, rates: null, ownAccounts: [] }).warnings).toStrictEqual([]);
  });
});

describe('summarise fixtures', () => {
  it('the 56 cases of summarise-inputs.json equal summarise.json with === per number', () => {
    const inputs = loadSummariseInputs();
    const expected = loadSummarise();
    const cases = [...inputs.archived, ...inputs.synthetic];
    const answers = [...expected.archived, ...expected.synthetic];
    expect(cases).toHaveLength(56);
    expect(answers.map((a) => a.name)).toStrictEqual(cases.map((c) => c.name));
    const rates = tableOf(inputs.rates);
    cases.forEach((c, i) => {
      const listings = c.listings.map((l) =>
        listingOf({
          id: l.id,
          amount: l.priceAmount,
          currency: l.priceCurrency,
          indexed: l.indexed,
        }),
      );
      const got = pinned(summarise(listings, { nowMs: inputs.nowMs, rates, ownAccounts: [] }));
      const old = answers[i]?.expected;
      // R29 departs from the old pricer (ADR-0011): its stale pages answered insufficient_data, ours stay ok.
      // The fixture bytes stay the old pricer's (PROVENANCE.md), the departure is applied here.
      const expected = old?.stale === true ? { ...old, status: 'ok' } : old;
      // toStrictEqual compares numbers with Object.is: === for every non-NaN number.
      expect({ name: c.name, ...got }).toStrictEqual({ name: c.name, ...expected });
    });
  });
});

describe('summarise PoE2 ring page', () => {
  it('d35 r0.json at the door.json rates answers band 0.19058133333333332 to 2, mode 2 chaos x3, median 2, 10 comparables, 0 fresh, stale, ok and tau* 0.9763060000000001', () => {
    const { r0, door } = loadD35();
    const listings = r0.fetch.body.result.map((entry) => Trade2ListingSchema.parse(entry));
    const s = summarise(listings, {
      nowMs: r0.ts,
      rates: tableOf(door.body.rates),
      ownAccounts: [],
    });
    expect(String(s.band?.low)).toBe('0.19058133333333332');
    expect(s.band?.high).toBe(2);
    expect(s.mode).toMatchObject({ amount: 2, currency: 'chaos', count: 3 });
    expect(s.median).toBe(2);
    expect(s.comparables).toBe(10);
    expect(s.freshCount).toBe(0);
    expect(s.stale).toBe(true);
    // The old door answered insufficient_data here (door.json); R29 keeps it ok (ADR-0011).
    expect(s.status).toBe('ok');
    expect(String(s.marketAsks)).toBe('0.9763060000000001');
  });
});

const positiveAsk = fc.double({ min: 0.001, max: 1_000_000, noNaN: true, noDefaultInfinity: true });

const chaosPage = (values: readonly number[]): Trade2Listing[] =>
  values.map((amount, i) =>
    listingOf({ id: `L${String(i)}`, amount, currency: 'chaos', indexed: '2026-08-01T00:00:00Z' }),
  );

const NOW = 1_785_628_800_000;

describe('summarise properties', () => {
  it('1 to 60 positive asks keep band.low <= tau* <= band.high, min(kept) <= band.low, band.high <= max(kept), the median lies between the two middle kept asks and is the middle ask on an odd count, kept ids are priced ids and a MAD of 0 keeps every ask', () => {
    fc.assert(
      fc.property(fc.array(positiveAsk, { minLength: 1, maxLength: 60 }), (values) => {
        const page = chaosPage(values);
        const s = summarise(page, { nowMs: NOW, rates: null, ownAccounts: [] });
        const sorted = ascending(s.kept.map((a) => a.chaos));
        const lowerMiddle = sorted[Math.floor((sorted.length - 1) / 2)] ?? Number.NaN;
        const upperMiddle = sorted[Math.floor(sorted.length / 2)] ?? Number.NaN;
        expect(s.median).toBeGreaterThanOrEqual(lowerMiddle);
        expect(s.median).toBeLessThanOrEqual(upperMiddle);
        if (sorted.length % 2 === 1) {
          expect(s.median).toBe(lowerMiddle);
        }
        const pricedIds = new Set(page.map((l) => l.id));
        for (const a of s.kept) {
          expect(pricedIds.has(a.listing.id)).toBe(true);
        }
        if (s.band !== null) {
          const tau = s.marketAsks ?? Number.NaN;
          expect(s.band.low).toBeLessThanOrEqual(tau);
          expect(tau).toBeLessThanOrEqual(s.band.high);
          expect(sorted[0]).toBeLessThanOrEqual(s.band.low);
          expect(s.band.high).toBeLessThanOrEqual(sorted.at(-1) ?? Number.NaN);
        } else {
          expect(s.marketAsks).toBeNull();
        }
        const centre = median(ascending(values));
        if (median(ascending(values.map((x) => Math.abs(x - centre)))) === 0) {
          expect(s.kept).toHaveLength(values.length);
        }
      }),
    );
    // More than half the page on one ask: the MAD is 0 and every ask stays.
    fc.assert(
      fc.property(positiveAsk, fc.array(positiveAsk, { maxLength: 29 }), (shared, others) => {
        const values = [...others, ...Array.from({ length: others.length + 1 }, () => shared)];
        const s = summarise(chaosPage(values), { nowMs: NOW, rates: null, ownAccounts: [] });
        expect(s.kept).toHaveLength(values.length);
        expect(s.outliersRemoved).toBe(0);
      }),
    );
  });
});
