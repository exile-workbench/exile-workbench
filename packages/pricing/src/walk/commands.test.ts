// @layer unit. S4 R11, R3: a search is counted before it is yielded, one past the budget is never
// yielded, and a body or id list the run already holds is answered at 0 spend.
import {
  ListingIdSchema,
  QueryIdSchema,
  type ListingId,
  type Trade2Listing,
  type Trade2SearchBody,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type { Answer, StatFilter, Trade2FetchOutcome } from '../types.ts';
import { fetchStep, searchStep, type SearchRequest, type StepLabel } from './commands.ts';
import { newRunState, type RunState } from './state.ts';

const statOf = (tradeId: string): StatFilter => ({
  tradeIds: [tradeId],
  text: tradeId,
  statRef: '+# to maximum Life',
  tag: tradeId.split('.')[0] ?? '',
  roll: { min: 50, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
  option: null,
  sourceTiers: [1],
  hidden: false,
  disabled: false,
});

const QUERY = QueryIdSchema.parse('q1');
const IDS: readonly ListingId[] = ['a1', 'a2'].map((id) => ListingIdSchema.parse(id));

const requestOf = (n: number): SearchRequest => {
  const body: Trade2SearchBody = {
    query: { status: { option: 'securable' }, name: `n${String(n)}` },
    sort: { price: 'asc' },
  };
  return { body, text: JSON.stringify(body) };
};

const LABEL = {
  kind: 'drop',
  dropped: ['x'],
  softened: null,
  factor: null,
} as const satisfies StepLabel;

const searchAnswer = (total: number, body: string): Answer => ({
  ok: true,
  value: { answer: { id: QUERY, result: IDS, total }, body, archived: null, recordId: null },
});

const fetchAnswer = (state: 'complete' | 'partial'): Answer => {
  const complete = state === 'complete';
  const outcome: Trade2FetchOutcome = {
    listings: IDS.map((id): Trade2Listing => ({ id, listing: {}, item: {} })),
    missing: [],
    unasked: complete ? [] : IDS,
    complete,
    error: null,
    warnings: [],
    archived: [],
  };
  return { ok: true, value: outcome };
};

const stateOf = (stats: readonly StatFilter[]): RunState =>
  newRunState({ stats, item: { baseType: null }, excludeListingIds: [] }, { tierTable: null });

/** Runs a search to its end, answering the yielded command with `total`. */
const searched = (state: RunState, n: number, total: number) => {
  const step = searchStep(state, requestOf(n), LABEL);
  const first = step.next();
  return first.done === true
    ? first.value
    : step.next(searchAnswer(total, requestOf(n).text)).value;
};

describe('searchStep', () => {
  it('counts the search and pushes its tape row before it yields, then sets the row total from the answer', () => {
    const state = stateOf([statOf('explicit.stat_1'), statOf('implicit.stat_2')]);
    const step = searchStep(state, requestOf(1), LABEL);

    const yielded = step.next();
    expect(yielded).toEqual({
      done: false,
      value: { kind: 'search', body: requestOf(1).body, text: requestOf(1).text },
    });
    expect(state.spend.searches).toBe(1);
    expect(state.steps).toEqual([
      {
        index: 1,
        kind: 'drop',
        mods: 2,
        total: null,
        dropped: ['x'],
        softened: null,
        factor: null,
        verdict: null,
      },
    ]);

    const done = step.next(searchAnswer(7, requestOf(1).text));
    expect(done.done).toBe(true);
    expect(state.steps[0]?.total).toBe(7);
  });

  it("a currency sweep's search takes none of the budget: a run of 4 rungs and a sweep buys its 5th rung and no 6th", () => {
    const state = stateOf([statOf('explicit.stat_1')]);
    state.spend.searches = 5;
    state.sweep.searches = 1;
    expect(searched(state, 1, 0)).toMatchObject({ ok: true });
    expect(searched(state, 2, 0)).toBe('over-budget');
  });

  it('never yields a search past the budget: the 6th of a droppable run and the 11th of an identity run', () => {
    const droppable = stateOf([statOf('explicit.stat_1')]);
    for (let n = 1; n <= 5; n += 1) {
      searched(droppable, n, 0);
    }
    const sixth = searchStep(droppable, requestOf(6), LABEL).next();
    expect(sixth).toEqual({ done: true, value: 'over-budget' });
    expect(droppable.spend.searches).toBe(5);
    expect(droppable.steps).toHaveLength(5);

    const identity = stateOf([statOf('implicit.stat_1')]);
    for (let n = 1; n <= 10; n += 1) {
      searched(identity, n, 0);
    }
    expect(identity.spend.searches).toBe(10);
    expect(searchStep(identity, requestOf(11), LABEL).next()).toEqual({
      done: true,
      value: 'over-budget',
    });
  });

  it('answers a body text already searched from the cache with no yield, no spend and no row, even at the budget', () => {
    const state = stateOf([statOf('explicit.stat_1')]);
    for (let n = 1; n <= 5; n += 1) {
      searched(state, n, n);
    }

    const again = searchStep(state, requestOf(2), LABEL).next();
    expect(again).toEqual({ done: true, value: searchAnswer(2, requestOf(2).text) });
    expect(state.spend.searches).toBe(5);
    expect(state.steps).toHaveLength(5);
  });

  it('keeps an Err answer out of the cache', () => {
    const state = stateOf([statOf('explicit.stat_1')]);
    const step = searchStep(state, requestOf(1), LABEL);
    step.next();
    const error: Answer = {
      ok: false,
      error: { kind: 'transport', cause: 'network', status: null, detail: 'x', retryAfterMs: null },
    };
    expect(step.next(error)).toEqual({ done: true, value: error });
    expect(state.answered.size).toBe(0);
    expect(state.steps[0]?.total).toBeNull();
  });
});

describe('fetchStep', () => {
  it('counts a fetch before it yields and answers a complete id list again from the cache at 0 fetches', () => {
    const state = stateOf([]);
    const step = fetchStep(state, QUERY, IDS);

    expect(step.next()).toEqual({
      done: false,
      value: { kind: 'fetch', queryId: QUERY, ids: IDS },
    });
    expect(state.spend.fetches).toBe(1);
    step.next(fetchAnswer('complete'));

    const again = fetchStep(state, QUERY, IDS).next();
    expect(again.done).toBe(true);
    expect(again.value).toMatchObject({
      ok: true,
      value: { complete: true, listings: [{ id: 'a1' }, { id: 'a2' }] },
    });
    expect(state.spend.fetches).toBe(1);
  });

  it('fetches an incomplete id list again', () => {
    const state = stateOf([]);
    const step = fetchStep(state, QUERY, IDS);
    step.next();
    step.next(fetchAnswer('partial'));

    expect(fetchStep(state, QUERY, IDS).next().done).toBe(false);
    expect(state.spend.fetches).toBe(2);
  });
});
