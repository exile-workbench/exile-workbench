// @layer unit. The My market rows over a hand-built view and stored rows.
import { describe, expect, it } from 'vitest';
import { LeagueIdSchema, ListingIdSchema, PRICE_RUN_VERSION } from '@exile-workbench/contracts';
import { LISTING_INPUT_VERSION } from '@exile-workbench/game-data';
import type { CheckRow, OwnListing, QueueView, RunLink, Sold } from '@exile-workbench/store';
import { repriceVerdict } from '@exile-workbench/pricing';
import { sourceRun } from './market-watch-fakes.ts';
import { myMarketRows } from './my-market-rows.ts';

const NOW = 1_793_016_000_000;
const HOUR = 3_600_000;
const LEAGUE = LeagueIdSchema.parse('Forbidden Rites');
const A = ListingIdSchema.parse('mine0001');
const B = ListingIdSchema.parse('mine0002');

const listing = (listingId: typeof A): OwnListing => ({
  league: LEAGUE,
  listingId,
  account: 'Owner#0001',
  firstSeenMs: NOW - 11 * HOUR,
  lastSeenMs: NOW,
  goneAtMs: null,
  goneKind: null,
  ask: {
    atMs: NOW,
    amount: 100,
    currency: 'exalted',
    priceType: '~price',
    indexedAtMs: NOW,
    archive: { file: 'f', offset: 0, length: 1 },
    resultIndex: 0,
  },
});

const row = (id: number, answer: string): CheckRow => ({
  id,
  ts: NOW - HOUR,
  kind: 'reprice',
  answer,
  answerV: PRICE_RUN_VERSION,
  status: 'ok',
  itemText: '{}',
  itemHash: 'h',
  rung0Hash: 'r',
  category: 'ring',
  refusal: null,
  rulesV: 1,
  ownKey: 'k',
});

describe('my market rows', () => {
  it("a listing with a replay run shows its band in the ask's currency, status, checkTs, comparablesN, verdict, nextCut at the section's schedule and deferredUntil, and a row whose answer fails PriceRunSchema is skipped and logged", () => {
    const run = sourceRun([]);
    const link = (checkId: number): RunLink => ({
      checkId,
      ts: NOW - HOUR,
      kind: 'replay',
      status: 'ok',
      verdict: 'overpriced',
    });
    const view: QueueView = {
      lastAskedAt: () => NOW - HOUR,
      newestRun: (id) => link(id === A ? 1 : 2),
      runs: (id) => [link(id === A ? 1 : 2)],
      deferral: (id) => (id === A ? { misses: 1, deferredUntil: NOW + HOUR, reason: 'x' } : null),
    };
    const warned: unknown[] = [];
    const rows = myMarketRows({
      listings: [listing(A), listing(B)],
      view,
      rows: new Map([
        [1, row(1, JSON.stringify(run))],
        [2, row(2, '{"v":1}')],
      ]),
      sold: new Map(),
      settings: { cutPercent: 10, cutHours: 12 },
      nowMs: NOW,
      log: { warn: (obj) => warned.push(obj) },
    });
    expect(rows.map((r) => r.listingId)).toEqual([A]);
    expect(warned).toEqual([{ listingId: B, checkId: 2 }]);
    const [first] = rows;
    const { band, price } = run;
    const { exalted } = run.rates;
    if (first === undefined || band === null || price === null || exalted === undefined) {
      throw new Error('no row, no band or no exalted rate');
    }
    expect(first).toMatchObject({
      band: {
        price: price.amount / exalted,
        low: band.low / exalted,
        high: band.high / exalted,
        currency: 'exalted',
      },
      status: 'ok',
      checkTs: NOW - HOUR,
      comparablesN: run.comparables,
      nextCut: { listedHours: 11, dueInHours: 1, due: false, target: 90 },
      deferredUntil: NOW + HOUR,
      priced: 'replay',
    });
    // The row carries the verdict over the newest run and the listing's own ask.
    expect(first.verdict).toEqual(
      repriceVerdict({
        run,
        ask: { amount: 100, currency: 'exalted' },
        underLowSinceMs: null,
        nowMs: NOW,
      }),
    );
  });

  it('a listing whose newest check was refused says why in words, not that it is not priced yet, an unknown reason plainly, and one never asked or refused by an older version reads not priced yet', () => {
    const rowOf = (refusal: string | null, rulesV: number | null = LISTING_INPUT_VERSION) => {
      const link: RunLink = {
        checkId: 1,
        ts: NOW - HOUR,
        kind: 'cold-start',
        status: null,
        verdict: null,
      };
      const [first] = myMarketRows({
        listings: [listing(A)],
        view: {
          lastAskedAt: () => NOW - HOUR,
          newestRun: () => (refusal === null ? null : link),
          runs: () => [],
          deferral: () => null,
        },
        rows: new Map([
          [
            1,
            {
              ...row(1, ''),
              kind: 'refused',
              answer: null,
              answerV: null,
              status: null,
              refusal,
              rulesV,
            },
          ],
        ]),
        sold: new Map(),
        settings: { cutPercent: 10, cutHours: 12 },
        nowMs: NOW,
        log: { warn: () => undefined },
      });
      expect(first?.verdict).toMatchObject({ action: 'silent', target: null });
      return first;
    };
    const reasonOf = (refusal: string | null): string | undefined => rowOf(refusal)?.verdict.reason;
    expect(reasonOf('not-ported')).toBe('the price check does not price this kind of item');
    expect(reasonOf('unique-candidates')).toBe('unidentified: it can be one of several uniques');
    expect(reasonOf('some-new-reason')).toBe('the price check refused this item');
    expect(reasonOf('exchange-kind')).toBe(
      "sold in the game's currency exchange: see its price there",
    );
    expect(reasonOf('stack-ask')).toBe(
      'a stack: not known yet if its ask is for one piece or for all',
    );
    expect(reasonOf('unrevealed-modifier')).toBe('unrevealed modifier: reveal it to get a price');
    expect(reasonOf('unreadable-listing')).toBe(
      'the listing holds a part this version cannot read',
    );
    expect(reasonOf('not-advanced')).toBe('the listing shows too little of this item');
    expect(reasonOf(null)).toBe('not priced yet');
    // Written before the row carried a version: the refusal may be gone in this one.
    expect(rowOf('not-ported', null)).toMatchObject({
      verdict: { reason: 'not priced yet' },
      priced: 'never',
      checkTs: null,
    });
  });

  it('M2 review A-W1: an ask under the low for 72 h reads unsold, for 24 h underpriced, and a re-list after the older runs reads underpriced', () => {
    const source = sourceRun([]);
    if (source.band === null) {
      throw new Error('no band');
    }
    // A band far above the trash line, the ask in chaos at half its low.
    const run = {
      ...source,
      band: { ...source.band, low: 1000, high: 2000 },
      price: source.price === null ? null : { ...source.price, amount: 1000 },
    };
    const under = (indexedAtMs: number): OwnListing => {
      const base = listing(A);
      if (base.ask === null) {
        throw new Error('no ask');
      }
      return { ...base, ask: { ...base.ask, amount: 500, currency: 'chaos', indexedAtMs } };
    };
    const link = (checkId: number, hoursAgo: number): RunLink => ({
      checkId,
      ts: NOW - hoursAgo * HOUR,
      kind: 'replay',
      status: 'ok',
      verdict: 'underpriced',
    });
    const verdictAt = (links: readonly RunLink[], indexedAtMs: number): string | undefined => {
      const view: QueueView = {
        lastAskedAt: () => links[0]?.ts ?? 0,
        newestRun: () => links[0] ?? null,
        runs: () => links,
        deferral: () => null,
      };
      const rows = myMarketRows({
        listings: [under(indexedAtMs)],
        view,
        rows: new Map(links.map((l) => [l.checkId, row(l.checkId, JSON.stringify(run))])),
        sold: new Map(),
        settings: { cutPercent: 10, cutHours: 12 },
        nowMs: NOW,
        log: { warn: () => undefined },
      });
      return rows[0]?.verdict.action;
    };
    const streak = [link(3, 1), link(2, 24), link(1, 72)];
    expect(verdictAt(streak, NOW - 80 * HOUR)).toBe('unsold');
    expect(verdictAt(streak.slice(0, 2), NOW - 80 * HOUR)).toBe('underpriced');
    // Re-listed 30 h ago: the 72 h run belongs to the old ask.
    expect(verdictAt(streak, NOW - 30 * HOUR)).toBe('underpriced');
  });

  const emptyView: QueueView = {
    lastAskedAt: () => 0,
    newestRun: () => null,
    runs: () => [],
    deferral: () => null,
  };
  const rowsOf = (listings: readonly OwnListing[], sold: ReadonlyMap<string, Sold>) =>
    myMarketRows({
      listings,
      view: emptyView,
      rows: new Map(),
      sold,
      settings: { cutPercent: 10, cutHours: 12 },
      nowMs: NOW,
      log: { warn: () => undefined },
    });

  it("a stamped listing's row carries sold at, amount and currency, and a listing re-indexed after its sale reads sold null", () => {
    const sale: Sold = {
      listingId: A,
      soldAt: NOW - HOUR,
      amount: 90,
      currency: 'exalted',
      chaosValue: null,
    };
    // soldMap holds no entry for a listing re-indexed after its sale (the peer's one sold rule), so B reads null.
    const rows = rowsOf([listing(A), listing(B)], new Map([[A, sale]]));
    expect(rows.map((r) => [r.listingId, r.sold])).toEqual([
      [A, { at: NOW - HOUR, amount: 90, currency: 'exalted' }],
      [B, null],
    ]);
  });

  it("a listing with S12a's vanished gone kind and no sold stamp reads sold null", () => {
    const vanished: OwnListing = { ...listing(A), goneAtMs: NOW, goneKind: 'vanished' };
    const rows = rowsOf([vanished, listing(B)], new Map());
    // The vanished listing is no listed row and never a sale, the listed one reads sold null.
    expect(rows.map((r) => [r.listingId, r.sold])).toEqual([[B, null]]);
  });
});
