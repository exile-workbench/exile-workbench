// @layer unit. S4 R15: the strict anchor is frozen after the dial, moved to the first later relaxation
// that answers more than 0 while its total is 0, never on a floor rung, and its ids are fetched under
// MIN_COMPARABLES. A failed anchor fetch is counted and the walk goes on.
import {
  ListingIdSchema,
  QueryIdSchema,
  type Trade2Listing,
  type Trade2SearchBody,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { drive } from '../testing/drive.ts';
import { listingOf } from '../testing/market.ts';
import type { Answer, Command, StatFilter } from '../types.ts';
import { maybeTakeAnchor, modVectorOf, type HeldRung } from './anchor-take.ts';
import { newRunState, type RunState } from './state.ts';

const statOf = (tradeId: string, min: number | null): StatFilter => ({
  tradeIds: [tradeId],
  text: `text of ${tradeId}`,
  statRef: tradeId,
  tag: 'explicit',
  roll: { min, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
  option: null,
  sourceTiers: [1],
  hidden: false,
  disabled: false,
});

const stateOf = (): RunState =>
  newRunState(
    {
      stats: [statOf('explicit.stat_1', 50), statOf('explicit.stat_2', null)],
      item: { baseType: null },
      excludeListingIds: [],
    },
    { tierTable: null },
  );

const LISTINGS: readonly Trade2Listing[] = Array.from({ length: 30 }, (_, n) =>
  listingOf({
    id: `a${String(n)}`,
    amount: 5 + n,
    currency: 'chaos',
    account: `Seller${String(n)}#0001`,
  }),
);

/** Rung `n` with `total` ids; its body names `n` so each rung has its own text. */
const rungOf = (n: number, total: number, after: HeldRung['after'] = 'relaxation'): HeldRung => {
  const body: Trade2SearchBody = {
    query: { status: { option: 'securable' }, name: `r${String(n)}` },
    sort: { price: 'asc' },
  };
  return {
    after,
    request: { body, text: JSON.stringify(body) },
    queryId: QueryIdSchema.parse(`q${String(n)}`),
    ids: LISTINGS.slice(0, Math.min(total, 30)).map((listing) => listing.id),
    total,
    stepIndex: n,
  };
};

const pageAnswer = (ids: readonly string[]): Answer => ({
  ok: true,
  value: {
    listings: LISTINGS.filter((listing) => ids.includes(listing.id)),
    missing: [],
    unasked: [],
    complete: true,
    error: null,
    warnings: [],
    archived: [],
  },
});

const answerFetch = (command: Command): Answer =>
  pageAnswer(command.kind === 'fetch' ? command.ids : []);

describe('maybeTakeAnchor', () => {
  it('freezes the request text, body, mod vector, dropped count, loweredMins and total after the dial, and fetches a thin rung once', () => {
    const state = stateOf();
    state.droppedMods.push('a dropped mod');
    state.loweredMins = true;
    const rung = rungOf(0, 3, 'dial');

    const { commands } = drive(maybeTakeAnchor(state, rung), answerFetch);

    expect(state.anchor).toEqual({
      text: rung.request.text,
      body: rung.request.body,
      queryId: rung.queryId,
      modVector: [
        { id: 'explicit.stat_1', text: 'text of explicit.stat_1', min: 50 },
        { id: 'explicit.stat_2', text: 'text of explicit.stat_2', min: null },
      ],
      droppedCount: 1,
      loweredMins: true,
      total: 3,
      rung: -1,
      failed: false,
    });
    expect(state.anchorStep).toBe(0);
    expect(commands).toEqual([{ kind: 'fetch', queryId: rung.queryId, ids: rung.ids }]);
    expect(state.spend.fetches).toBe(1);
    expect(state.pages.get(rung.queryId)?.map((listing) => listing.id)).toEqual(['a0', 'a1', 'a2']);
    expect(state.relaxations).toBe(0);

    state.active.splice(0, 1);
    state.loweredMins = false;
    expect(state.anchor?.modVector).toHaveLength(2);
    expect(state.anchor?.loweredMins).toBe(true);
  });

  it('takes the dial rung at a total of 0 with no fetch and moves to the first relaxation that answers more than 0, once', () => {
    const state = stateOf();
    expect(drive(maybeTakeAnchor(state, rungOf(0, 0, 'dial')), answerFetch).commands).toEqual([]);
    expect(state.anchor?.total).toBe(0);
    expect(state.anchor?.rung).toBe(0);

    expect(drive(maybeTakeAnchor(state, rungOf(1, 0)), answerFetch).commands).toEqual([]);
    expect(state.anchor?.queryId).toBe('q0');

    const drop = rungOf(2, 3);
    const moved = drive(maybeTakeAnchor(state, drop), answerFetch);
    expect(state.anchor?.queryId).toBe('q2');
    expect(state.anchor?.total).toBe(3);
    expect(state.anchor?.rung).toBe(2);
    expect(state.anchorStep).toBe(2);
    expect(moved.commands).toEqual([{ kind: 'fetch', queryId: drop.queryId, ids: drop.ids }]);

    expect(drive(maybeTakeAnchor(state, rungOf(3, 4)), answerFetch).commands).toEqual([]);
    expect(state.anchor?.queryId).toBe('q2');
    expect(state.relaxations).toBe(3);
    expect(state.spend.fetches).toBe(1);
  });

  it('never takes or moves the anchor on a floor rung', () => {
    const state = stateOf();
    drive(maybeTakeAnchor(state, rungOf(0, 0, 'dial')), answerFetch);
    state.floorMode = true;

    const floor = drive(maybeTakeAnchor(state, rungOf(1, 3)), answerFetch);
    expect(floor.commands).toEqual([]);
    expect(state.anchor?.queryId).toBe('q0');
    expect(state.relaxations).toBe(1);
  });

  it('fetches no anchor page at MIN_COMPARABLES or more, and none already held', () => {
    const state = stateOf();
    expect(drive(maybeTakeAnchor(state, rungOf(0, 5, 'dial')), answerFetch).commands).toEqual([]);
    expect(state.anchor?.total).toBe(5);

    const held = stateOf();
    const rung = rungOf(0, 2, 'dial');
    held.pages.set(rung.queryId, [...LISTINGS.slice(0, 2)]);
    expect(drive(maybeTakeAnchor(held, rung), answerFetch).commands).toEqual([]);
    expect(held.spend.fetches).toBe(0);
  });

  it('a failed anchor fetch (partial or Err) keeps the anchor marked failed, holds no page, answers fetch-failed for the caller to count, and the walk goes on', () => {
    const partial: Answer = {
      ok: true,
      value: {
        listings: LISTINGS.slice(0, 1),
        missing: [],
        unasked: [ListingIdSchema.parse('a1'), ListingIdSchema.parse('a2')],
        complete: false,
        error: { kind: 'transport', cause: 'http', status: 502, detail: 'x', retryAfterMs: null },
        warnings: [],
        archived: [],
      },
    };
    const err: Answer = {
      ok: false,
      error: { kind: 'transport', cause: 'network', status: null, detail: 'x', retryAfterMs: null },
    };
    for (const answer of [partial, err]) {
      const state = stateOf();
      const rung = rungOf(0, 3, 'dial');
      const { commands, result } = drive(maybeTakeAnchor(state, rung), [answer]);
      expect(commands).toHaveLength(1);
      expect(result).toBe('fetch-failed');
      expect(state.anchor?.queryId).toBe(rung.queryId);
      expect(state.anchor?.failed).toBe(true);
      expect(state.pages.size).toBe(0);
      // The driver owns the count (classify.ts): the generator alone leaves it at 0.
      expect(state.fetchFailures).toBe(0);
    }
    const fine = stateOf();
    expect(drive(maybeTakeAnchor(fine, rungOf(0, 3, 'dial')), answerFetch).result).toBe('ok');
    expect(fine.anchor?.failed).toBe(false);
  });
});

describe('modVectorOf', () => {
  it('answers the first trade id, the text and the min of each active stat in order, null for no id or no roll', () => {
    const noId: StatFilter = { ...statOf('explicit.stat_3', 7), tradeIds: [] };
    const noRoll: StatFilter = { ...statOf('explicit.stat_4', 1), roll: null };
    expect(modVectorOf([statOf('explicit.stat_1', -3), noId, noRoll])).toEqual([
      { id: 'explicit.stat_1', text: 'text of explicit.stat_1', min: -3 },
      { id: null, text: 'text of explicit.stat_3', min: 7 },
      { id: 'explicit.stat_4', text: 'text of explicit.stat_4', min: null },
    ]);
  });
});
