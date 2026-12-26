// @layer unit. S4 R24, R37, R38: the tail. No held search or a held total of 0 is no market, a run never a
// refusal; the final page comes from a held page at 0 fetches or one fetch; a page with no convertible stranger
// ask is no market with the sentence naming why.
import { QueryIdSchema, type Trade2Listing } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { drive } from '../testing/drive.ts';
import { inputOf, listingOf, ratesOf, scriptedMarket, searchOf } from '../testing/market.ts';
import type { StatFilter } from '../types.ts';
import type { HeldRung } from './anchor-take.ts';
import { finish } from './finish.ts';
import { preflight } from './preflight.ts';
import { newRunState, type RunState } from './state.ts';
import { recordStep } from './tape.ts';
import { NO_MARKET_WARNING, tail, type Finished } from './tail.ts';

const statOf = (tradeId: string, hidden = { hidden: false }): StatFilter => ({
  tradeIds: [tradeId],
  text: `text of ${tradeId}`,
  statRef: '+#% to Fire Resistance',
  tag: 'explicit',
  roll: { min: 30, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
  option: null,
  sourceTiers: [null],
  hidden: hidden.hidden,
  disabled: false,
});

const FIRE = statOf('explicit.stat_fire');
const INPUT = inputOf([FIRE]);
const CTX = {
  nowMs: 0,
  rates: ratesOf({ divine: 100, exalted: 0.5 }),
  ownAccounts: ['Me#1'],
} as const;

const heldOf = (listings: readonly Trade2Listing[]): HeldRung => ({
  after: 'dial',
  request: searchOf(INPUT, [FIRE]),
  queryId: QueryIdSchema.parse('q1'),
  ids: listings.map((listing) => listing.id),
  total: listings.length,
  stepIndex: 0,
});

/** A state whose three rungs answered 0: three searches spent, three tape rows. */
const zeroWalk = (): RunState => {
  const state = newRunState(INPUT, { tierTable: null });
  for (const kind of ['rung0', 'soften', 'soften']) {
    state.spend.searches += 1;
    recordStep(state, {
      kind,
      mods: 1,
      total: 0,
      dropped: null,
      softened: null,
      factor: null,
      verdict: null,
    });
  }
  return state;
};

const noMarketOf = (finished: Finished): Extract<Finished, { kind: 'no-market' }> => {
  if (finished.kind !== 'no-market') {
    throw new Error(`expected no-market, got ${finished.kind}`);
  }
  return finished;
};

describe('tail', () => {
  it('every rung at 0 is no-market with the warning No market: nothing comparable is listed right now, the tape and its spend, never a refusal', () => {
    for (const held of [null, { ...heldOf([]), total: 0 }]) {
      const state = zeroWalk();
      const { commands, result } = drive(tail(state, { ...CTX, held }), []);
      expect(commands).toStrictEqual([]);
      const done = finish(noMarketOf(result), state, CTX);
      expect(done.status).toBe('no-market');
      expect(done.warnings).toStrictEqual(['No market: nothing comparable is listed right now.']);
      expect(NO_MARKET_WARNING).toBe('No market: nothing comparable is listed right now.');
      expect([
        done.price,
        done.basis,
        done.band,
        done.floor,
        done.info,
        done.queryId,
      ]).toStrictEqual([null, null, null, null, null, null]);
      expect(done.summary).toBeNull();
      expect(state.spend).toStrictEqual({ searches: 3, fetches: 0 });
      expect(state.steps.map((step) => step.total)).toStrictEqual([0, 0, 0]);
    }
  });

  it('no sendable stat refuses no-searchable-stat with 0 commands, every ask own is no-market with only your own listings matched and the own-listings sentence, and no convertible ask is no-market with the unconvertible sentence naming the currencies', () => {
    // No sendable stat: the refusal comes before any search, nothing spent and nothing on the tape.
    const refused = preflight(inputOf([statOf('explicit.stat_fire', { hidden: true })]), {
      rates: CTX.rates,
      storeWritable: true,
    });
    expect(refused).toMatchObject({
      ok: false,
      error: { kind: 'no-searchable-stat', spend: { searches: 0, fetches: 0 }, steps: [] },
    });

    // Every fetched ask is own: one fetch, then no market with both sentences.
    const own = [1, 2, 3].map((n) =>
      listingOf({ id: `own${String(n)}`, amount: 5, currency: 'chaos', account: 'Me#1' }),
    );
    const ownState = newRunState(INPUT, { tierTable: null });
    const ownRun = drive(tail(ownState, { ...CTX, held: heldOf(own) }), scriptedMarket([], own));
    expect(ownRun.commands.map((command) => command.kind)).toStrictEqual(['fetch']);
    const ownDone = finish(noMarketOf(ownRun.result), ownState, CTX);
    expect(ownDone.status).toBe('no-market');
    expect(ownDone.warnings).toStrictEqual([
      'only your own listings matched',
      '3 similar items for sale, 3 of them your own, which leaves 0: too few for a price',
    ]);
    expect(ownState.spend.fetches).toBe(1);

    // No ask converts: no market naming the currencies in first-seen order, each once; a held page costs 0 fetches.
    const odd = [
      listingOf({ id: 'a1', amount: 1, currency: 'mirror', account: 'Seller#1' }),
      listingOf({ id: 'a2', amount: 2, currency: 'annul', account: 'Seller#2' }),
      listingOf({ id: 'a3', amount: 3, currency: 'mirror', account: 'Me#1' }),
    ];
    const oddState = newRunState(INPUT, { tierTable: null });
    oddState.pages.set(QueryIdSchema.parse('q1'), [...odd]);
    const oddRun = drive(tail(oddState, { ...CTX, held: heldOf(odd) }), []);
    expect(oddRun.commands).toStrictEqual([]);
    const oddDone = finish(noMarketOf(oddRun.result), oddState, CTX);
    expect(oddDone.status).toBe('no-market');
    expect(oddDone.warnings).toStrictEqual([
      '3 similar items for sale, none at a price we can convert: they ask for mirror, annul',
    ]);
  });

  it('a page with one priced stranger is the final page, and a failed final fetch is handed to the walk', () => {
    const page = [listingOf({ id: 's1', amount: 5, currency: 'chaos', account: 'Seller#1' })];
    const state = newRunState(INPUT, { tierTable: null });
    const priced = drive(tail(state, { ...CTX, held: heldOf(page) }), scriptedMarket([], page));
    expect(priced.result).toStrictEqual({ kind: 'priced', rung: heldOf(page), page });

    const failed = drive(
      tail(newRunState(INPUT, { tierTable: null }), { ...CTX, held: heldOf(page) }),
      [
        {
          ok: false,
          error: {
            kind: 'transport',
            cause: 'network',
            status: null,
            detail: 'x',
            retryAfterMs: null,
          },
        },
      ],
    );
    expect(failed.result.kind).toBe('fetch-failed');
  });

  it("R36: the final page drops the state's excluded ids, the one source the searches read", () => {
    const excluded = listingOf({ id: 'l0', amount: 1, currency: 'chaos', account: 'Seller#0' });
    const stranger = listingOf({ id: 's1', amount: 5, currency: 'chaos', account: 'Seller#1' });
    const page = [excluded, stranger];
    const state = newRunState({ ...INPUT, excludeListingIds: [excluded.id] }, { tierTable: null });
    const run = drive(tail(state, { ...CTX, held: heldOf(page) }), scriptedMarket([], page));
    expect(run.result).toStrictEqual({ kind: 'priced', rung: heldOf(page), page: [stranger] });
  });
});
