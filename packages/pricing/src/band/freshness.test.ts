// @layer unit. S4 Task 5 (R29 / AC32): an ask's age, its freshness and the stale page.
import { CurrencyIdSchema, ListingIdSchema, type Trade2Listing } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { ageInDays, isFresh } from './freshness.ts';
import { summarise } from './summarise.ts';

const DAY_MS = 86_400_000;
const NOW_MS = 1_785_628_800_000;
const isoAt = (ms: number): string => new Date(ms).toISOString().replace('.000Z', 'Z');

const listing = (id: string, amount: number, indexed: string): Trade2Listing => ({
  id: ListingIdSchema.parse(id),
  listing: {
    indexed,
    price: { type: '~price', amount, currency: CurrencyIdSchema.parse('chaos') },
  },
  item: {},
});

const page = (indexedOf: (i: number) => string): Trade2Listing[] =>
  [10, 11, 12, 13, 14].map((amount, i) => listing(`L${String(i)}`, amount, indexedOf(i)));

const ctx = { nowMs: NOW_MS, rates: null, ownAccounts: [] } as const;

const OLD_MARKET = 'Old listings:';

const oldMarketLines = (warnings: readonly string[]): string[] =>
  warnings.filter((line) => line.startsWith(OLD_MARKET));

/** Asks of `amount currency` at an age in days, `undefined` age = an unparseable stamp. */
const aged = (ask: {
  readonly id: string;
  readonly amount: number;
  readonly currency: string;
  readonly days: number | undefined;
  readonly account?: string;
}): Trade2Listing => ({
  id: ListingIdSchema.parse(ask.id),
  listing: {
    indexed: ask.days === undefined ? 'not a date' : isoAt(NOW_MS - ask.days * DAY_MS),
    price: { type: '~price', amount: ask.amount, currency: CurrencyIdSchema.parse(ask.currency) },
    ...(ask.account === undefined ? {} : { account: { name: ask.account } }),
  },
  item: {},
});

const exaltedCtx = {
  nowMs: NOW_MS,
  rates: {
    rateOf: (currency: string) => (currency === 'exalted' ? 0.5 : null),
    from: { source: 'held', downloadedMs: 0, bodySha256: '0'.repeat(64) },
  },
  ownAccounts: ['Me#1'],
} as const;

/**
 * Five kept stranger asks (38 exalted = 19 chaos, then 20..23 chaos), a stranger outlier at 1 chaos the MAD
 * filter rejects and an own ask at 2 chaos, every one older than 2 days.
 */
const oldPage = (youngest: number | undefined): Trade2Listing[] => [
  aged({ id: 'own', amount: 2, currency: 'chaos', days: 3, account: 'Me#1' }),
  aged({ id: 'outlier', amount: 1, currency: 'chaos', days: 3 }),
  aged({ id: 'k19', amount: 38, currency: 'exalted', days: youngest }),
  aged({ id: 'k20', amount: 20, currency: 'chaos', days: 10 }),
  aged({ id: 'k21', amount: 21, currency: 'chaos', days: 43 }),
  aged({ id: 'k22', amount: 22, currency: 'chaos', days: 50 }),
  aged({ id: 'k23', amount: 23, currency: 'chaos', days: 60 }),
];

describe('freshness', () => {
  it('five asks older than 2 days are ok with stale true, the band kept and an old market warning, and one ask exactly 2 days old is ok, not stale, with no warning', () => {
    const old = summarise(
      page(() => isoAt(NOW_MS - 2 * DAY_MS - 1000)),
      ctx,
    );
    expect(old.status).toBe('ok');
    expect(old.stale).toBe(true);
    expect(old.freshCount).toBe(0);
    expect(old.band).not.toBeNull();
    expect(oldMarketLines(old.warnings)).toHaveLength(1);

    const oneAtTwoDays = summarise(
      page((i) => (i === 0 ? isoAt(NOW_MS - 2 * DAY_MS) : isoAt(NOW_MS - 3 * DAY_MS))),
      ctx,
    );
    expect(oneAtTwoDays.status).toBe('ok');
    expect(oneAtTwoDays.stale).toBe(false);
    expect(oneAtTwoDays.freshCount).toBe(1);
    expect(oldMarketLines(oneAtTwoDays.warnings)).toStrictEqual([]);
  });

  it('the old market warning names the kept count, the youngest age, the median age and the cheapest kept stranger ask as listed (own asks and rejected outliers left out)', () => {
    const s = summarise(oldPage(8.5), exaltedCtx);
    expect(s.status).toBe('ok');
    expect(s.stale).toBe(true);
    expect(s.comparables).toBe(5);
    expect(s.droppedMine).toBe(1);
    expect(s.rejected.map((a) => a.id)).toStrictEqual(['outlier']);
    expect(s.medianAgeDays).toBe(43);
    expect(oldMarketLines(s.warnings)).toStrictEqual([
      'Old listings: the newest of 5 similar items was listed or repriced 8 days ago, the middle one 43 days ago. They are still for sale, so expect no more than this. The cheapest asks 38 exalted. How fast it sells is not known.',
    ]);
  });

  it('own asks of every listed account are left out of the comparables and of the cheapest stranger ask', () => {
    const page = [
      ...oldPage(8.5),
      aged({ id: 'alt', amount: 3, currency: 'chaos', days: 3, account: 'Alt#2' }),
    ];
    const s = summarise(page, { ...exaltedCtx, ownAccounts: ['Me#1', 'Alt#2'] });
    expect(s.comparables).toBe(5);
    expect(s.droppedMine).toBe(2);
    expect(oldMarketLines(s.warnings)).toStrictEqual([
      'Old listings: the newest of 5 similar items was listed or repriced 8 days ago, the middle one 43 days ago. They are still for sale, so expect no more than this. The cheapest asks 38 exalted. How fast it sells is not known.',
    ]);
  });

  it('an undated kept ask is left out of the youngest age and the median, and a page with no dated kept ask says so', () => {
    const s = summarise(oldPage(undefined), exaltedCtx);
    expect(s.stale).toBe(true);
    expect(s.medianAgeDays).toBe(46.5);
    expect(oldMarketLines(s.warnings)).toStrictEqual([
      'Old listings: the newest of 5 similar items was listed or repriced 10 days ago, the middle one 46 days ago. They are still for sale, so expect no more than this. The cheapest asks 38 exalted. How fast it sells is not known.',
    ]);

    const undated = summarise(
      page(() => 'not a date'),
      ctx,
    );
    expect(undated.status).toBe('ok');
    expect(undated.stale).toBe(true);
    // Undated is not proven old: the line says the age is unknown, never "Old market".
    expect(undated.warnings).toStrictEqual([
      'Listing age unknown: none of the 5 similar items has a readable date, so none is proven old. They are still for sale, so expect no more than this. The cheapest asks 10 chaos. How fast it sells is not known.',
    ]);
  });

  it('too few asks and none fresh are insufficient, never stale', () => {
    const run = summarise(page(() => isoAt(NOW_MS - 5 * DAY_MS)).slice(0, 4), ctx);
    expect(run.status).toBe('insufficient_data');
    expect(run.stale).toBe(false);
    expect(run.band).toBeNull();
    expect(oldMarketLines(run.warnings)).toStrictEqual([]);
  });
});

describe('isFresh', () => {
  it('is inclusive at 2 days, false past it, and a future stamp ages 0', () => {
    expect(isFresh(isoAt(NOW_MS - 2 * DAY_MS), NOW_MS)).toBe(true);
    expect(isFresh(isoAt(NOW_MS - 2 * DAY_MS - 1000), NOW_MS)).toBe(false);
    expect(isFresh(isoAt(NOW_MS + DAY_MS), NOW_MS)).toBe(true);
    expect(ageInDays(isoAt(NOW_MS + DAY_MS), NOW_MS)).toBe(0);
  });

  it('an absent or unparseable stamp is never fresh and has no age', () => {
    expect(isFresh(undefined, NOW_MS)).toBe(false);
    expect(isFresh('yesterday', NOW_MS)).toBe(false);
    // Offset-less date-times are local time in Date.parse: never read.
    expect(isFresh('2026-08-01T00:00:00', NOW_MS)).toBe(false);
    expect(Number.isNaN(ageInDays(undefined, NOW_MS))).toBe(true);
  });

  it('reads an explicit offset and fractional seconds', () => {
    expect(isoAt(NOW_MS)).toBe('2026-08-02T00:00:00Z');
    expect(ageInDays('2026-08-01T02:00:00+02:00', NOW_MS)).toBe(1);
    expect(ageInDays('2026-08-01T00:00:00.000Z', NOW_MS)).toBe(1);
  });

  it('leaves an undated kept ask out of medianAgeDays, null when no kept ask is dated', () => {
    const dated = summarise(
      page((i) => (i < 2 ? 'not a date' : isoAt(NOW_MS - (i - 1) * DAY_MS))),
      ctx,
    );
    expect(dated.medianAgeDays).toBe(2);
    expect(dated.freshCount).toBe(2);
    expect(
      summarise(
        page(() => 'not a date'),
        ctx,
      ).medianAgeDays,
    ).toBeNull();
  });
});
