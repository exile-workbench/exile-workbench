// @layer unit. S4 R31-R34, R36: the finish. An applied anchor over 1 or 2 stranger asks withholds its band as
// info, over 3 it is the headline; a floor-mode walk answers the floor, never a price, as a check of the anchor.
import { QueryIdSchema, type Trade2Listing } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { inputOf, listingOf, ratesOf, searchOf } from '../testing/market.ts';
import type { StatFilter } from '../types.ts';
import { modVectorOf, type HeldRung } from './anchor-take.ts';
import { summarise } from '../band/summarise.ts';
import { finish } from './finish.ts';
import { newRunState, type RunState } from './state.ts';

const statOf = (tradeId: string, min: number): StatFilter => ({
  tradeIds: [tradeId],
  text: `text of ${tradeId}`,
  statRef: '+#% to Fire Resistance',
  tag: 'explicit',
  roll: { min, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
  option: null,
  sourceTiers: [null],
  hidden: false,
  disabled: false,
});

const FIRE = statOf('explicit.stat_fire', 30);
const COLD = statOf('explicit.stat_cold', 20);
const INPUT = inputOf([FIRE, COLD]);
// 01.01.2027 00:00 UTC: every ask is listed at the clock, so fresh.
const NOW_MS = 1_798_761_600_000;
const INDEXED = '2027-01-01T00:00:00Z';
const CTX = {
  nowMs: NOW_MS,
  rates: ratesOf({ divine: 100, exalted: 0.5 }),
  ownAccounts: ['Me#1'],
} as const;
const ANCHOR_ID = QueryIdSchema.parse('qa');
const FINAL_ID = QueryIdSchema.parse('qf');

const ask = (id: string, chaos: number, account = 'Seller#1'): Trade2Listing =>
  listingOf({ id, amount: chaos, currency: 'chaos', indexed: INDEXED, account });

/** Ten stranger asks of 10..19 chaos. */
const FINAL_PAGE = Array.from({ length: 10 }, (_, n) => ask(`f${String(n)}`, 10 + n));

/** FINAL_PAGE's asks, every one listed 12 days before the clock. */
const STALE_PAGE = Array.from({ length: 10 }, (_, n) =>
  listingOf({
    id: `s${String(n)}`,
    amount: 10 + n,
    currency: 'chaos',
    indexed: '2026-12-20T00:00:00Z',
    account: 'Seller#1',
  }),
);
const STALE_LINE =
  'Old listings: the newest of 10 similar items was listed or repriced 12 days ago, the middle one 12 days ago. They are still for sale, so expect no more than this. The cheapest asks 10 chaos. How fast it sells is not known.';

/** The relaxed band as `summarise` answers it (R27 order: high is 15.399999999999999 in binary64). */
const RELAXED = summarise(FINAL_PAGE, CTX).band ?? { low: Number.NaN, high: Number.NaN };

const finalRung = (active: readonly StatFilter[]): HeldRung => ({
  after: 'relaxation',
  request: searchOf(INPUT, active),
  queryId: FINAL_ID,
  ids: FINAL_PAGE.map((listing) => listing.id),
  total: 40,
  stepIndex: 2,
});

/** The anchor frozen on rung 0 over both stats, its page `anchorPage`; the walk then dropped COLD. */
const anchoredState = (anchorPage: readonly Trade2Listing[]): RunState => {
  const state = newRunState(INPUT, { tierTable: null });
  const rung0 = searchOf(INPUT, [FIRE, COLD]);
  state.anchor = {
    text: rung0.text,
    body: rung0.body,
    queryId: ANCHOR_ID,
    modVector: modVectorOf([FIRE, COLD]),
    droppedCount: 0,
    loweredMins: false,
    total: anchorPage.length,
    rung: 0,
    failed: false,
  };
  state.pages.set(ANCHOR_ID, [...anchorPage]);
  state.active = [FIRE];
  state.droppedMods.push(COLD.text);
  return state;
};

describe('finish', () => {
  it('an applied anchor over 1 or 2 stranger asks (own asks beside them not counted) is insufficient_data with price and band null, info the relaxed band with the identical asks cheapest first and the reason too few identical asks (D-173), and over 3 it is ok with basis anchor', () => {
    const own = ask('o1', 50, 'Me#1');
    const cases = [
      {
        page: [100],
        strangers: [100],
        reason: 'too few identical items: other players list 1 with every modifier of yours',
      },
      {
        page: [120, 100],
        strangers: [100, 120],
        reason: 'too few identical items: other players list 2 with every modifier of yours',
      },
    ];
    for (const { page, strangers, reason } of cases) {
      const state = anchoredState([own, ...page.map((chaos, n) => ask(`a${String(n)}`, chaos))]);
      const done = finish(
        { kind: 'priced', rung: finalRung([FIRE]), page: FINAL_PAGE },
        state,
        CTX,
      );
      expect(done.strictAnchor).toMatchObject({
        applied: true,
        asks: strangers,
        ownAsks: [50],
        relaxedLow: 11.8,
      });
      expect(done.status).toBe('insufficient_data');
      expect(done.price).toBeNull();
      expect(done.band).toBeNull();
      expect(done.basis).toBeNull();
      // No range is built from the identical asks: the range is the similar items' market (R31's relaxed band).
      expect(done.info).toStrictEqual({
        low: RELAXED.low,
        high: RELAXED.high,
        reason,
        asks: strangers.map((chaos) => ({ chaos, amount: chaos, currency: 'chaos' })),
      });
    }

    const state = anchoredState([own, ask('a0', 100), ask('a1', 120), ask('a2', 140)]);
    const done = finish({ kind: 'priced', rung: finalRung([FIRE]), page: FINAL_PAGE }, state, CTX);
    expect(done.status).toBe('ok');
    expect(done.basis).toBe('anchor');
    expect(done.price).toBe(100);
    expect(done.band).toStrictEqual({ low: 100, high: 100 });
    expect(done.info).toBeNull();
    expect(done.strictAnchor?.separatedBy).toStrictEqual([COLD.text]);
  });

  it("a floor-mode walk ending on a priced page carries floor with the dropped identity labels, price null and the anchor snapshot's body and mod vector", () => {
    // Floor mode: the anchor page holds no stranger, only an own ask.
    const state = anchoredState([ask('o1', 50, 'Me#1')]);
    state.floorMode = true;
    state.droppedIdentity.push('text of explicit.stat_cold (enchant)');
    const anchor = state.anchor;
    const done = finish({ kind: 'priced', rung: finalRung([FIRE]), page: FINAL_PAGE }, state, CTX);
    expect(done.floor).toStrictEqual({
      low: RELAXED.low,
      high: RELAXED.high,
      droppedIdentity: ['text of explicit.stat_cold (enchant)'],
      asks: [10, 11, 12, 13, 14].map((chaos) => ({
        chaos,
        amount: chaos,
        currency: 'chaos',
        indexed: INDEXED,
      })),
    });
    expect(done.price).toBeNull();
    expect(done.band).toBeNull();
    expect(done.status).toBe('insufficient_data');
    expect(done.summary?.comparables).toBe(0);
    expect(done.droppedMine).toBe(1);
    expect(done.queryBody).toBe(anchor?.text);
    expect(done.queryBody).not.toBe(finalRung([FIRE]).request.text);
    expect(done.modVector).toStrictEqual(modVectorOf([FIRE, COLD]));
    expect(done.droppedMods).toStrictEqual([]);
    expect(done.totalMatching).toBe(1);
  });

  it('a relaxed band with no anchor past it is ok with basis band', () => {
    const state = newRunState(INPUT, { tierTable: null });
    const done = finish(
      { kind: 'priced', rung: finalRung([FIRE, COLD]), page: FINAL_PAGE },
      state,
      CTX,
    );
    expect(done.status).toBe('ok');
    expect(done.basis).toBe('band');
    expect(done.price).toBe(11.8);
    expect(done.band).toStrictEqual({ low: 11.8, high: RELAXED.high });
    expect(done.strictAnchor).toBeNull();
    expect(done.queryId).toBe(FINAL_ID);
  });

  it('a stale final page with no anchor past it keeps the status ok, the band and price band.low, with the old market warning and no info', () => {
    const state = newRunState(INPUT, { tierTable: null });
    const done = finish(
      { kind: 'priced', rung: finalRung([FIRE, COLD]), page: STALE_PAGE },
      state,
      CTX,
    );
    expect(done.summary?.stale).toBe(true);
    expect(done.status).toBe('ok');
    expect(done.basis).toBe('band');
    expect(done.band).toStrictEqual({ low: 11.8, high: RELAXED.high });
    expect(done.price).toBe(done.band?.low);
    expect(done.info).toBeNull();
    expect(done.summary?.warnings).toStrictEqual([STALE_LINE]);
  });

  it('a thin applied anchor over a stale final page is insufficient_data and gives both reasons', () => {
    const state = anchoredState([ask('a0', 100), ask('a1', 120)]);
    const done = finish({ kind: 'priced', rung: finalRung([FIRE]), page: STALE_PAGE }, state, CTX);
    expect(done.strictAnchor?.applied).toBe(true);
    expect(done.status).toBe('insufficient_data');
    expect(done.price).toBeNull();
    expect(done.band).toBeNull();
    expect(done.info).toStrictEqual({
      low: RELAXED.low,
      high: RELAXED.high,
      reason: 'too few identical items: other players list 2 with every modifier of yours',
      asks: [
        { chaos: 100, amount: 100, currency: 'chaos' },
        { chaos: 120, amount: 120, currency: 'chaos' },
      ],
    });
    expect(done.summary?.warnings).toStrictEqual([STALE_LINE]);
  });
});
