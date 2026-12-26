// @layer unit. S6 R23a (D-172a): the withdrawn-call count of a cancelled run's trade calls. S4 counts one fetch per
// command, an R44a resend included, so a resend withdrawn after the first send paid chunk 0 is no withdrawn fetch.
import {
  LeagueIdSchema,
  ListingIdSchema,
  QueryIdSchema,
  type ListingId,
} from '@exile-workbench/contracts';
import type { Trade2Client } from '@exile-workbench/trade';
import { describe, expect, it } from 'vitest';
import { tradeDeps } from './cancel.ts';

const LEAGUE = LeagueIdSchema.parse('Dawn');
const QUERY = QueryIdSchema.parse('q1');

const unused = (): never => {
  throw new Error('not used');
};

type FetchAnswer = Awaited<ReturnType<Trade2Client['fetch']>>;

const page = (unasked: readonly ListingId[], error: 'budget' | null): FetchAnswer => ({
  ok: true,
  value: {
    listings: [],
    missing: [],
    unasked: [...unasked],
    complete: unasked.length === 0,
    error:
      error === null
        ? null
        : { kind: 'refused', reason: 'budget', retryAfterMs: 1000, detail: 'wait-bound' },
    warnings: [],
    archived: [],
  },
  archived: null,
});

const clientOf = (answers: FetchAnswer[]): Trade2Client => ({
  search: unused,
  fetch: async () => {
    const next = answers.shift();
    if (next === undefined) {
      throw new Error('no answer left');
    }
    return Promise.resolve(next);
  },
  exchange: unused,
  leagues: unused,
  tradeData: unused,
  status: unused,
  sessionSaved: unused,
  ownShopSearch: unused,
  history: unused,
  account: unused,
});

const ids = (from: number, n: number): ListingId[] =>
  Array.from({ length: n }, (_, i) =>
    ListingIdSchema.parse(`id${String(from + i).padStart(2, '0')}`),
  );

describe('cancelled run trade calls', () => {
  it('an R44a resend withdrawn after chunk 0 of the first send was paid counts no withdrawn fetch', async () => {
    const cancel = new AbortController();
    // The first send pays chunk 0 and leaves 10 ids refused at the bank; the resend of those 10 is withdrawn whole.
    const trade = tradeDeps(clientOf([page(ids(10, 10), 'budget'), page(ids(10, 10), null)]), {
      league: LEAGUE,
      stop: new AbortController().signal,
      origin: 'overlay',
    });
    await trade.deps.fetch(QUERY, ids(0, 20), cancel.signal);
    cancel.abort();
    await trade.deps.fetch(QUERY, ids(10, 10), cancel.signal);

    expect(trade.withdrawn).toEqual({ searches: 0, fetches: 0 });
  });

  it('a fetch withdrawn whole with no earlier send of its query counts one withdrawn fetch', async () => {
    const cancel = new AbortController();
    cancel.abort();
    const trade = tradeDeps(clientOf([page(ids(0, 20), null)]), {
      league: LEAGUE,
      stop: new AbortController().signal,
      origin: 'overlay',
    });
    await trade.deps.fetch(QUERY, ids(0, 20), cancel.signal);

    expect(trade.withdrawn).toEqual({ searches: 0, fetches: 1 });
  });
});
