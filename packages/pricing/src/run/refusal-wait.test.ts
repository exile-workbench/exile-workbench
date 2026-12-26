// @layer unit. S4 R44, R44a, AC50: the run's one waited refusal, shared by search and fetch.
import {
  ListingIdSchema,
  QueryIdSchema,
  type ListingId,
  type QueryId,
} from '@exile-workbench/contracts';
import { describe, expect, it, vi } from 'vitest';
import { inputOf, listingOf, searchOf } from '../testing/market.ts';
import type {
  Answer,
  CallError,
  Command,
  PricingDeps,
  Refused,
  Trade2FetchOutcome,
} from '../types.ts';
import { classify } from './classify.ts';
import { callWithWait } from './refusal-wait.ts';

const QUERY: QueryId = QueryIdSchema.parse('q1');
const IDS: readonly ListingId[] = Array.from({ length: 20 }, (_, i) =>
  ListingIdSchema.parse(`id${String(i).padStart(2, '0')}`),
);
const SEARCH = searchOf(inputOf([]), []);
const FETCH = { kind: 'fetch', queryId: QUERY, ids: IDS } as const satisfies Command;

const budget = (retryAfterMs: number | null): Refused => ({
  kind: 'refused',
  reason: 'budget',
  retryAfterMs,
  detail: 'bank',
});

const searchOk = (): Answer => ({
  ok: true,
  value: {
    answer: { id: QUERY, result: IDS, total: 20 },
    body: SEARCH.text,
    archived: null,
    recordId: null,
  },
});

const listingsOf = (ids: readonly ListingId[]): Trade2FetchOutcome['listings'] =>
  ids.map((id) => listingOf({ id, amount: 1, currency: 'exalted' }));

const page = (
  ids: readonly ListingId[],
  rest: { readonly unasked: readonly ListingId[]; readonly error: CallError | null },
): Answer => ({
  ok: true,
  value: {
    listings: listingsOf(ids),
    missing: [],
    unasked: rest.unasked,
    complete: rest.error === null,
    error: rest.error,
    warnings: [],
    archived: [],
  },
});

/** Fake deps answering scripted answers in order, and a fake clock that only counts what it was asked. */
const fakeDeps = (answers: readonly Answer[]) => {
  const queue = [...answers];
  // An answer arrives on a later microtask, as a real call's would.
  const next = async (): Promise<Answer> => {
    const answer = await Promise.resolve(queue.shift());
    if (answer === undefined) {
      throw new Error('the script ran out of answers');
    }
    return answer;
  };
  return {
    search: vi.fn<PricingDeps['search']>(async () => {
      const answer = await next();
      if (!answer.ok) {
        return answer;
      }
      if (!('answer' in answer.value)) {
        throw new Error('a search was scripted a fetch answer');
      }
      return { ok: true, value: answer.value };
    }),
    fetch: vi.fn<PricingDeps['fetch']>(async () => {
      const answer = await next();
      if (!answer.ok) {
        return answer;
      }
      if (!('complete' in answer.value)) {
        throw new Error('a fetch was scripted a search answer');
      }
      return { ok: true, value: answer.value };
    }),
    delay: vi.fn<PricingDeps['delay']>(async () => {
      await Promise.resolve();
    }),
    gateMs: () => 1000,
  };
};

type WaitState = { spend: { searches: number; fetches: number }; refusalsWaited: 0 | 1 };

/** A run that has counted `searches` searches, the current command included. */
const stateAt = (searches: number, fetches = 0): WaitState => ({
  spend: { searches, fetches },
  refusalsWaited: 0,
});

const signal = new AbortController().signal;

describe('refusal wait', () => {
  it('a bank refusal of 30000 ms on a fake clock waits once through deps.delay and resends the same body, a second refusal ends budget with its retryAfterMs, a refusal of 120001 ms or on the first call ends budget with no wait, a one-sender failure of 5000 ms waits once, and a 20-id fetch with chunk 1 refused fetches only the 10 unasked ids and returns 20 listings in id order', async () => {
    // search 3 refused for 30 s: one wait, the same body resent, counted once
    const third = fakeDeps([{ ok: false, error: budget(30_000) }, searchOk()]);
    const state = stateAt(3);
    const resent = await callWithWait(SEARCH, { deps: third, state, signal });
    expect(resent).toEqual(searchOk());
    expect(third.delay.mock.calls).toEqual([[30_000, signal]]);
    expect(third.search.mock.calls).toEqual([
      [SEARCH.text, signal],
      [SEARCH.text, signal],
    ]);
    expect(state).toEqual({ spend: { searches: 3, fetches: 0 }, refusalsWaited: 1 });

    // a second refusal in the same run (here a fetch): handed back unwaited, the driver ends `budget`
    state.spend.fetches = 1;
    const second = fakeDeps([{ ok: false, error: budget(45_000) }]);
    const refused = await callWithWait(FETCH, { deps: second, state, signal });
    expect(second.delay).not.toHaveBeenCalled();
    expect(second.fetch).toHaveBeenCalledTimes(1);
    expect(classify(refused, 'fetch', second.gateMs)).toMatchObject({
      kind: 'wait',
      retryAfterMs: 45_000,
    });

    // 120001 ms asks more than MAX_REFUSAL_WAIT_MS, and 120000 ms is still waited
    for (const [retryAfterMs, waits] of [
      [120_001, 0],
      [120_000, 1],
    ] as const) {
      const deps = fakeDeps([{ ok: false, error: budget(retryAfterMs) }, searchOk()]);
      await callWithWait(SEARCH, { deps, state: stateAt(3), signal });
      expect(deps.delay).toHaveBeenCalledTimes(waits);
    }

    // the first call of the run (only itself counted): no wait
    const first = fakeDeps([{ ok: false, error: budget(30_000) }]);
    const firstState = stateAt(1);
    const unwaited = await callWithWait(SEARCH, { deps: first, state: firstState, signal });
    expect(unwaited).toEqual({ ok: false, error: budget(30_000) });
    expect(first.delay).not.toHaveBeenCalled();
    expect(firstState.refusalsWaited).toBe(0);

    // A transport that was not ready: waited 5000 ms once and resent
    const oneSender = fakeDeps([
      {
        ok: false,
        error: {
          kind: 'transport',
          cause: 'one-sender',
          status: null,
          detail: 'one sender',
          retryAfterMs: 5000,
        },
      },
      searchOk(),
    ]);
    const afterOneSender = await callWithWait(SEARCH, {
      deps: oneSender,
      state: stateAt(2),
      signal,
    });
    expect(afterOneSender).toEqual(searchOk());
    expect(oneSender.delay.mock.calls).toEqual([[5000, signal]]);

    // R44a: chunk 1 of a 20-id fetch refused, one wait, only the 10 unasked ids fetched
    const [head, tail] = [IDS.slice(0, 10), IDS.slice(10)];
    const partial = fakeDeps([
      page(head, { unasked: tail, error: budget(30_000) }),
      page([...tail].reverse(), { unasked: [], error: null }),
    ]);
    const merged = await callWithWait(FETCH, { deps: partial, state: stateAt(1, 1), signal });
    expect(partial.delay.mock.calls).toEqual([[30_000, signal]]);
    expect(partial.fetch.mock.calls).toEqual([
      [QUERY, IDS, signal],
      [QUERY, tail, signal],
    ]);
    expect(merged.ok && 'complete' in merged.value && merged.value.complete).toBe(true);
    expect(
      merged.ok && 'listings' in merged.value && merged.value.listings.map((l) => l.id),
    ).toEqual(IDS);
  });

  it('a refusal with no retryAfterMs is not waited', async () => {
    const deps = fakeDeps([{ ok: false, error: budget(null) }]);
    await callWithWait(SEARCH, { deps, state: stateAt(3), signal });
    expect(deps.delay).not.toHaveBeenCalled();
  });

  it('a partial fetch that stopped is neither waited nor resent', async () => {
    const stopped: CallError = {
      kind: 'refused',
      reason: 'stopped',
      retryAfterMs: null,
      detail: 'stop',
    };
    const deps = fakeDeps([page(IDS.slice(0, 10), { unasked: IDS.slice(10), error: stopped })]);
    const answer = await callWithWait(FETCH, { deps, state: stateAt(1, 1), signal });
    expect(deps.delay).not.toHaveBeenCalled();
    expect(deps.fetch).toHaveBeenCalledTimes(1);
    expect(classify(answer, 'fetch', deps.gateMs)).toMatchObject({ kind: 'stopping' });
  });

  it('a resend of the unasked ids that fails keeps the first chunk and carries the new error', async () => {
    const [head, tail] = [IDS.slice(0, 10), IDS.slice(10)];
    const badGateway: CallError = {
      kind: 'trade-error',
      status: 502,
      code: null,
      message: 'bad gateway',
      class: 'other',
    };
    const deps = fakeDeps([
      page(head, { unasked: tail, error: budget(30_000) }),
      { ok: false, error: badGateway },
    ]);
    const answer = await callWithWait(FETCH, { deps, state: stateAt(1, 1), signal });
    expect(
      answer.ok && 'listings' in answer.value && answer.value.listings.map((l) => l.id),
    ).toEqual(head);
    expect(classify(answer, 'fetch', deps.gateMs)).toMatchObject({ kind: 'failed-fetch' });
  });
});
