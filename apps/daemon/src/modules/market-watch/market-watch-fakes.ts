// Test doubles of the market-watch module tests: the recorded fetch page, a rate table, a source run, a fake replay
// transport counting what it was sent. Every value is read from the contract's recorded fixtures, never typed by hand.
import { readFixture } from '@exile-workbench/config/testing';
import {
  CurrencyIdSchema,
  parseJson,
  PriceRunSchema,
  QueryIdSchema,
  Trade2FetchAnswerSchema,
  type ListingId,
  type PriceRun,
  type Result,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import type { RateTable, ReplayDeps } from '@exile-workbench/pricing';
import { z } from 'zod';

const queryId = () => QueryIdSchema.parse('q-market-watch');

/** Every test-store commit lands on the writer's next fake monotonic turn: turn the clock until `work` settles. */
export const drive = async <T>(
  mono: { readonly advanceAsync: (ms: number) => Promise<void> },
  work: Promise<T>,
): Promise<T> => {
  const state = { done: false };
  const finished = work.then(
    () => {
      state.done = true;
    },
    () => {
      state.done = true;
    },
  );
  for (let turn = 0; turn < 500 && !state.done; turn += 1) {
    await mono.advanceAsync(0);
  }
  await finished;
  return work;
};

/** The contract's recorded securable fetch page (10 listings). */
export const recordedListings = (): readonly Trade2Listing[] => {
  const record = parseJson(
    readFixture('packages/contracts/fixtures/trade2/f/fetch-securable.json'),
    z.object({ body: z.string() }),
    'fetch-securable.json',
  );
  if (!record.ok) {
    throw new Error('fetch-securable.json does not parse');
  }
  const body = parseJson(record.value.body, Trade2FetchAnswerSchema, 'Trade2FetchAnswer');
  if (!body.ok) {
    throw new Error('fetch-securable.json body does not parse');
  }
  return body.value.result.flatMap((l) => (l === null ? [] : [l]));
};

/** A rate for every currency the recorded page asks in. */
export const ratesFor = (listings: readonly Trade2Listing[]): RateTable => {
  const rates = new Map<string, number>([
    ['chaos', 1],
    ['divine', 300],
    ['exalted', 2],
  ]);
  for (const l of listings) {
    const c = l.listing.price?.currency;
    if (c !== undefined && !rates.has(c)) {
      rates.set(c, 3);
    }
  }
  return {
    rateOf: (currency) => rates.get(currency) ?? null,
    from: { source: 'held', downloadedMs: 0, bodySha256: '0'.repeat(64) },
  };
};

/** The ring run priced off its band, its strict anchor taken but not applied, keeping the given listings. */
export const sourceRun = (keep: readonly ListingId[]): PriceRun => {
  const ring = parseJson(
    readFixture('packages/contracts/fixtures/price/run-ring.json'),
    PriceRunSchema,
    'PriceRun',
  );
  if (!ring.ok || ring.value.strictAnchor === null) {
    throw new Error('run-ring.json lost its strict anchor');
  }
  const base = ring.value.listings[0];
  if (base === undefined) {
    throw new Error('run-ring.json holds no listing');
  }
  return {
    ...ring.value,
    basis: 'band',
    strictAnchor: { ...ring.value.strictAnchor, applied: false },
    listings: keep.map((id) => ({ ...base, id, currency: CurrencyIdSchema.parse('exalted') })),
  };
};

type Scripted = {
  readonly result: readonly ListingId[];
  readonly total: number | null;
  readonly listings: readonly Trade2Listing[];
};

export type FakeTransport = {
  readonly deps: ReplayDeps;
  readonly searches: string[];
  readonly fetches: (readonly ListingId[])[];
};

/** Answers each search with its script (or the error), each fetch with the script's listings. */
export const fakeTransport = (
  scripts: readonly (Scripted | Result<never, CallError>)[],
): FakeTransport => {
  const queue = [...scripts];
  let current: Scripted | null = null;
  const t: FakeTransport = {
    searches: [],
    fetches: [],
    deps: {
      search: async (text) => {
        t.searches.push(text);
        const next = queue.shift();
        if (next === undefined) {
          throw new Error('an unscripted search');
        }
        if ('ok' in next) {
          if (next.ok) {
            throw new Error('a scripted search answers an error or a script');
          }
          return Promise.resolve({ ok: false, error: next.error });
        }
        current = next;
        return Promise.resolve({
          ok: true,
          value: {
            answer: { id: queryId(), result: [...next.result], total: next.total },
            body: text,
            archived: null,
            recordId: null,
          },
        });
      },
      fetch: async (_queryId, ids) => {
        t.fetches.push(ids);
        return Promise.resolve({
          ok: true,
          value: {
            listings: current?.listings ?? [],
            missing: [],
            unasked: [],
            complete: true,
            error: null,
            warnings: [],
            archived: [],
          },
        });
      },
      delay: async () => Promise.resolve(),
      gateMs: () => 1000,
      signal: new AbortController().signal,
    },
  };
  return t;
};

/** The trade client's call error as the pricing run's deps carry it. */
type CallError = Extract<Awaited<ReturnType<ReplayDeps['search']>>, { ok: false }>['error'];

export const bankRefusal = (): Result<never, CallError> => ({
  ok: false,
  error: { kind: 'refused', reason: 'budget', retryAfterMs: 60_000, detail: 'background-wait' },
});

export const ggg400 = (): Result<never, CallError> => ({
  ok: false,
  error: { kind: 'trade-error', status: 400, class: 'query', code: 2, message: 'Invalid query' },
});
