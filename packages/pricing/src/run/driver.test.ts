// @layer unit. S4 R40, R43, R45-R47 (AC45, AC49, AC51, AC53, AC54): `runPricing` runs the walk's commands
// through fake deps on a fake clock, ends a run on a 429, an unwaited refusal or a stop whatever phase asked,
// never rejects, and draws its run id from `ctx.rng` only.
import {
  ListingIdSchema,
  PriceRunSchema,
  QueryIdSchema,
  type ListingId,
  type PriceRun,
  type PriceStep,
  type QueryId,
  type Result,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { contextOf, inputOf, listingOf, rolledStats } from '../testing/market.ts';
import type {
  Answer,
  CallError,
  PricingDeps,
  PricingInput,
  RunContext,
  StatFilter,
  Trade2FetchOutcome,
  Trade2SearchResult,
} from '../types.ts';
import { runPricing } from './driver.ts';

const NOW_MS = 1_789_732_800_000;
const FRESH = new Date(NOW_MS).toISOString();
const ME = 'Me#1';

// Five droppable stats: rung 0 and two dial rungs at 0, a drop at 3 (the anchor, fetched), a drop at 12 (the quorum).
const FIVE = {
  stats: () => rolledStats('explicit.stat_', 5, 20),
  totals: [0, 0, 0, 3, 12],
} as const;
// Eight droppable stats against 0, 0, 0, 0, 7: five searches, then the held rung's one final fetch.
const EIGHT = {
  stats: () => rolledStats('explicit.stat_', 8, 10),
  totals: [0, 0, 0, 0, 7],
} as const;
// Three presence-only identity stats on a rung of 3 own asks: 3 floor subsets, then the winner's top-up.
const FLOOR = {
  stats: () => rolledStats('implicit.stat_', 3, null),
  totals: [3, 30, 30, 30],
  own: { search: 1 },
} as const;
// Nine rolled identity stats, every rung at 12 with 7 strangers: 10 searches, each with its quorum fetch.
const NINE = {
  stats: () => rolledStats('implicit.stat_', 9, 10),
  totals: Array.from({ length: 10 }, () => 12),
  own: { fromAsk: 7 },
} as const;

type Own = { readonly search?: number; readonly fromAsk?: number };

type Scenario = {
  readonly stats: () => StatFilter[];
  readonly totals: readonly number[];
  readonly own?: Own;
};

/** A complete page with nothing missing. */
const PAGE = {
  missing: [],
  unasked: [],
  complete: true,
  error: null,
  warnings: [],
  archived: [],
} as const;

type Call =
  | { readonly kind: 'search'; readonly text: string }
  | { readonly kind: 'fetch'; readonly queryId: QueryId; readonly ids: readonly ListingId[] };

/**
 * Search n answers `totals[n-1]` ids `s<n>x<k>` under `q<n>`, each ask 100 + k chaos, fresh, own when `own(n)`
 * (from listing `ownFrom(k)` on). A fetch answers the listings of its ids in order.
 */
const marketOf = (totals: readonly number[], own: Own = {}): ((call: Call) => Answer) => {
  const pool = new Map<string, Trade2Listing>();
  const searched = { n: 0 };
  return (call) => {
    if (call.kind === 'fetch') {
      const listings = call.ids.flatMap((id) => pool.get(id) ?? []);
      return { ok: true, value: { ...PAGE, listings } };
    }
    searched.n += 1;
    const n = searched.n;
    const total = totals[n - 1] ?? 0;
    const ids = Array.from({ length: total }, (_, k) =>
      ListingIdSchema.parse(`s${String(n)}x${String(k)}`),
    );
    for (const [k, id] of ids.entries()) {
      const mine = own.search === n || (own.fromAsk !== undefined && k >= own.fromAsk);
      const account = mine ? ME : 'Seller#2';
      pool.set(id, listingOf({ id, amount: 100 + k, currency: 'chaos', indexed: FRESH, account }));
    }
    const answer = { id: QueryIdSchema.parse(`q${String(n)}`), result: ids, total };
    return { ok: true, value: { answer, body: call.text, archived: null, recordId: null } };
  };
};

type Value = Trade2SearchResult | Trade2FetchOutcome;

/** The answer as the family's type; a value of the other family is a broken script. */
const narrow = <V extends Value>(
  answer: Answer,
  is: (value: Value) => value is V,
): Result<V, CallError> => {
  if (!answer.ok) {
    return answer;
  }
  if (is(answer.value)) {
    return { ok: true, value: answer.value };
  }
  throw new Error('an answer of the other family was scripted');
};
const asSearch = (answer: Answer) =>
  narrow(answer, (value): value is Trade2SearchResult => 'answer' in value);
const asFetch = (answer: Answer) =>
  narrow(answer, (value): value is Trade2FetchOutcome => 'complete' in value);

const ctxOf = (rng: () => string = () => 'a'.repeat(32)): RunContext =>
  contextOf({ rng, ownAccounts: [ME], nowMs: NOW_MS });

/** Answers call n (1-based over both families), or hands it to the market; `stop` aborts the daemon signal. */
type At = { readonly n: number; readonly market: () => Answer; readonly stop: () => void };
type Respond = (at: At) => Answer;
type Market = (call: Call) => Answer;

type Options = {
  /** The fake clock's ms call n takes. */
  readonly msOf?: (n: number) => number;
  readonly gateMs?: PricingDeps['gateMs'];
  /** Runs inside the fake `delay` after the clock moved. */
  readonly onDelay?: (stop: () => void) => void;
};

/** Fake deps on a fake clock: every call, page and tape row is kept. */
const harness = (market: Market, respond: Respond | null, options: Options = {}) => {
  const controller = new AbortController();
  const stop = (): void => {
    controller.abort(new Error('the daemon stops'));
  };
  const clock = { now: 0 };
  const calls: Call[] = [];
  const pages: (readonly Trade2Listing[])[] = [];
  const steps: PriceStep[] = [];
  const answer = async (call: Call): Promise<Answer> => {
    calls.push(call);
    const n = calls.length;
    clock.now += options.msOf?.(n) ?? 0;
    // An answer arrives on a later microtask, as a real call's would.
    await Promise.resolve();
    return respond === null ? market(call) : respond({ n, market: () => market(call), stop });
  };
  const deps = {
    search: vi.fn<PricingDeps['search']>(async (text) =>
      asSearch(await answer({ kind: 'search', text })),
    ),
    fetch: vi.fn<PricingDeps['fetch']>(async (queryId, ids) =>
      asFetch(await answer({ kind: 'fetch', queryId, ids })),
    ),
    delay: vi.fn<PricingDeps['delay']>(async (ms) => {
      clock.now += ms;
      await Promise.resolve();
      options.onDelay?.(stop);
    }),
    gateMs: vi.fn<PricingDeps['gateMs']>(options.gateMs ?? ((): number => 1000)),
    priceExchange: vi.fn<PricingDeps['priceExchange']>(() => {
      throw new Error('a ladder run never prices an exchange line');
    }),
    onPage: vi.fn<PricingDeps['onPage']>((listings) => pages.push(listings)),
    onStep: vi.fn<PricingDeps['onStep']>((step) => steps.push(step)),
    signal: controller.signal,
  } satisfies PricingDeps;
  return { deps, clock, calls, pages, steps };
};

/** The call errors the cases script (S3's shapes). */
const E = {
  query: { kind: 'trade-error', status: 400, code: null, message: 'bad query', class: 'query' },
  session: { kind: 'trade-error', status: 401, code: null, message: 'login', class: 'session' },
  limited: { kind: 'trade-error', status: 429, code: null, message: 'slow', class: 'rate-limited' },
  bad: { kind: 'trade-error', status: 502, code: null, message: 'bad gateway', class: 'other' },
  network: { kind: 'transport', cause: 'network', status: null, detail: 'x', retryAfterMs: null },
  http: { kind: 'transport', cause: 'http', status: 502, detail: 'x', retryAfterMs: null },
  aborted: { kind: 'transport', cause: 'aborted', status: null, detail: 'x', retryAfterMs: null },
  wait30: { kind: 'refused', reason: 'budget', retryAfterMs: 30_000, detail: 'bank' },
  wait120: { kind: 'refused', reason: 'budget', retryAfterMs: 120_000, detail: 'bank' },
} as const satisfies Record<string, CallError>;

const failed = (error: CallError): Answer => ({ ok: false, error });

/** The market's fetch, stopped on `error` after its first listing arrived. */
const partial = (market: () => Answer, error: CallError): Answer => {
  const whole = asFetch(market());
  if (!whole.ok) {
    throw new Error('partial: the market failed');
  }
  const [first, ...rest] = whole.value.listings;
  const listings = first === undefined ? [] : [first];
  const unasked = rest.map((listing) => listing.id);
  return { ok: true, value: { ...whole.value, listings, unasked, complete: false, error } };
};

/** Answers call `at` by `answer`, every other call from the market. */
const on =
  (at: number, answer: (market: () => Answer, stop: () => void) => Answer): Respond =>
  (call) =>
    call.n === at ? answer(call.market, call.stop) : call.market();

const refusalOf = <T, E>(result: Result<T, E>): E => {
  if (result.ok) {
    throw new Error('the run priced, a refusal was expected');
  }
  return result.error;
};

const runOf = <E>(result: Result<PriceRun, E>): PriceRun => {
  if (!result.ok) {
    throw new Error(`the run refused: ${JSON.stringify(result.error)}`);
  }
  return result.value;
};

/** The scenario's market with call `n` answered by `answer`, or untouched with no `n`. */
const scripted = (
  s: Scenario,
  at: { readonly n: number; readonly answer: Parameters<typeof on>[1] } | null,
  options: Options = {},
) => harness(marketOf(s.totals, s.own), at === null ? null : on(at.n, at.answer), options);

const run = async (
  scenario: Scenario,
  h: ReturnType<typeof harness>,
  ctx: RunContext = ctxOf(),
): ReturnType<typeof runPricing> => runPricing(inputOf(scenario.stats()), ctx, h.deps);

afterEach(() => {
  vi.restoreAllMocks();
});

const fail = (error: CallError) => () => failed(error);
const NONE = { searches: 0, fetches: 0 } as const;

describe('runPricing', () => {
  it('a TradeError 400 on rung 2 refuses trade-error with spend 2 and a tape of 2 rows, class session is session-refused, a TransportFailure is upstream, and an anchor fetch answering Ok{complete:false} fails the anchor, tells onPage nothing of it and goes on', async () => {
    const query = scripted(FIVE, { n: 2, answer: fail(E.query) });
    const refused = refusalOf(await run(FIVE, query));
    expect([refused.kind, refused.spend]).toStrictEqual([
      'trade-error',
      { searches: 2, fetches: 0 },
    ]);
    expect(refused.steps).toHaveLength(2);
    expect(query.steps).toStrictEqual(refused.steps);

    const session = scripted(FIVE, { n: 2, answer: fail(E.session) });
    expect(refusalOf(await run(FIVE, session)).kind).toBe('session-refused');
    const network = scripted(FIVE, { n: 2, answer: fail(E.network) });
    expect(refusalOf(await run(FIVE, network)).kind).toBe('upstream');

    // Call 5 is the anchor fetch of the drop rung at 3: one of its 3 ids arrives, then a 502.
    const anchor = scripted(FIVE, { n: 5, answer: (m) => partial(m, E.http) });
    const priced = runOf(await run(FIVE, anchor));
    // The final page is the only one told: the arrived listing of the failed one could be the dearest.
    expect(anchor.pages).toHaveLength(1);
    expect(anchor.pages[0]?.map((listing) => listing.id)).not.toStrictEqual(['s4x0']);
    expect(anchor.calls.map((call) => call.kind).join()).toBe(
      'search,search,search,search,fetch,search,fetch',
    );
    expect(priced.status).toBe('ok');
    expect(priced.warnings).toContain('1 page of listings could not be read and is left out');
    expect(priced.spend).toStrictEqual({ searches: 5, fetches: 2 });
  });

  it('a step that throws or a deps.fetch that rejects after 2 paid searches resolves Err upstream with spend 2 and never rejects', async () => {
    // Search 2 answers a total the walk cannot read: the step reading it throws.
    const unreadable = {
      id: QueryIdSchema.parse('q2'),
      result: [],
      get total(): number {
        throw new Error('a step threw');
      },
    };
    const broken = scripted(FIVE, {
      n: 2,
      answer: () => ({
        ok: true,
        value: { answer: unreadable, body: '', archived: null, recordId: null },
      }),
    });
    const thrown = refusalOf(await run(FIVE, broken));
    expect([thrown.kind, thrown.spend]).toStrictEqual(['upstream', { searches: 2, fetches: 0 }]);
    expect(thrown.error).toContain('a step threw');

    // Rung 0 at 0, the dial's first rung at 3: the anchor fetch (call 3) rejects.
    const rejecting = scripted({ ...FIVE, totals: [0, 3] }, null);
    rejecting.deps.fetch.mockRejectedValueOnce(new Error('socket hang up'));
    const promise = run(FIVE, rejecting);
    await expect(promise).resolves.toMatchObject({ ok: false });
    const rejected = refusalOf(await promise);
    expect(rejected.kind).toBe('upstream');
    expect(rejected.error).toContain('socket hang up');
    // The rejected fetch may have reached GGG: it stays counted beside the 2 paid searches.
    expect(rejected.spend).toStrictEqual({ searches: 2, fetches: 1 });
  });

  it('a quorum, anchor, subset, top-up or final fetch answering 429, or Ok{complete:false} with a 429 error, ends rate-limited with that fetch counted and retryAfterMs equal to the fake gateMs (at least 1000) and a final 502 or TransportFailure ends trade-error or upstream', async () => {
    const gateMs = (family: 'search' | 'fetch'): number => (family === 'fetch' ? 4000 : 3000);
    const cases = [
      { name: 'anchor', s: FIVE, n: 5, spend: { searches: 4, fetches: 1 } },
      { name: 'quorum', s: FIVE, n: 7, spend: { searches: 5, fetches: 2 } },
      { name: 'subset', s: FLOOR, n: 4, spend: { searches: 2, fetches: 2 } },
      { name: 'top-up', s: FLOOR, n: 9, spend: { searches: 4, fetches: 5 } },
      { name: 'final', s: EIGHT, n: 6, spend: { searches: 5, fetches: 1 } },
    ] as const;
    for (const c of cases) {
      // The call is the fetch the case names, the last of the clean run for a top-up and a final.
      const clean = scripted(c.s, null);
      await run(c.s, clean);
      expect(clean.calls[c.n - 1]?.kind, c.name).toBe('fetch');

      const h = scripted(c.s, { n: c.n, answer: fail(E.limited) }, { gateMs });
      const refused = refusalOf(await run(c.s, h));
      expect([refused.kind, refused.retryAfterMs], c.name).toStrictEqual(['rate-limited', 4000]);
      expect(refused.spend, c.name).toStrictEqual(c.spend);
      expect(h.calls, c.name).toHaveLength(c.n);
    }

    // A partial anchor fetch whose error is a 429: rate-limited, and no page is told.
    const partly = scripted(FIVE, { n: 5, answer: (m) => partial(m, E.limited) }, { gateMs });
    const limited = refusalOf(await run(FIVE, partly));
    expect([limited.kind, limited.retryAfterMs]).toStrictEqual(['rate-limited', 4000]);
    expect(limited.spend).toStrictEqual({ searches: 4, fetches: 1 });
    expect(partly.calls).toHaveLength(5);
    expect(partly.pages).toHaveLength(0);

    const bad = scripted(EIGHT, { n: 6, answer: fail(E.bad) });
    const badGateway = refusalOf(await run(EIGHT, bad));
    expect([badGateway.kind, badGateway.spend]).toStrictEqual([
      'trade-error',
      { searches: 5, fetches: 1 },
    ]);
    const down = scripted(EIGHT, { n: 6, answer: fail(E.network) });
    expect(refusalOf(await run(EIGHT, down)).kind).toBe('upstream');
  });

  it('an abort during a search or the waited refusal ends stopping with the spend so far, and 10 searches and 10 fetches at 60000 ms each plus one 120000 ms refusal finish at 1320000 ms with no deadline', async () => {
    const abort = (stop: () => void): never => {
      stop();
      throw new DOMException('This operation was aborted', 'AbortError');
    };
    // The daemon stops while search 3 is in flight: S3 answers it aborted, or the promise rejects.
    const aborted = scripted(FIVE, {
      n: 3,
      answer: (_m, stop) => {
        stop();
        return failed(E.aborted);
      },
    });
    const rejected = scripted(FIVE, { n: 3, answer: (_m, stop) => abort(stop) });
    for (const h of [aborted, rejected]) {
      const stopped = refusalOf(await run(FIVE, h));
      expect([stopped.kind, stopped.spend]).toStrictEqual([
        'stopping',
        { searches: 3, fetches: 0 },
      ]);
      expect(h.calls).toHaveLength(3);
    }

    // Search 3 is refused for 30 s and the daemon stops during the wait: the refused call was never paid.
    const waiting = scripted(FIVE, { n: 3, answer: fail(E.wait30) }, { onDelay: abort });
    const stoppedWaiting = refusalOf(await run(FIVE, waiting));
    expect([stoppedWaiting.kind, stoppedWaiting.spend]).toStrictEqual([
      'stopping',
      { searches: 2, fetches: 0 },
    ]);
    expect(waiting.deps.delay.mock.calls).toStrictEqual([[30_000, waiting.deps.signal]]);
    expect(waiting.calls).toHaveLength(3);

    // R46: no deadline. Each paid call takes 60 s; the bank refuses call 3 at once and asks 120 s.
    const slow = scripted(
      NINE,
      { n: 3, answer: fail(E.wait120) },
      { msOf: (n) => (n === 3 ? 0 : 60_000) },
    );
    const finished = runOf(await run(NINE, slow));
    expect(finished.spend).toStrictEqual({ searches: 10, fetches: 10 });
    expect(slow.deps.delay.mock.calls).toStrictEqual([[120_000, slow.deps.signal]]);
    expect(slow.calls).toHaveLength(21);
    expect(slow.clock.now).toBe(1_320_000);
  });

  it("two runs on one seeded rng carry the rng's values as runId and Math.random is never called", async () => {
    const random = vi.spyOn(Math, 'random');
    // A seeded fake answering 32 lower-case hex characters per draw.
    const seeded = (seed: number): (() => string) => {
      const state = { x: seed };
      return () => {
        state.x += 7919;
        return state.x.toString(16).padStart(32, '0');
      };
    };
    const rng = vi.fn(seeded(42));
    const expected = seeded(42);
    const h = scripted(FIVE, null);

    const first = runOf(await run(FIVE, h, ctxOf(rng)));
    const second = runOf(await run(FIVE, scripted(FIVE, null), ctxOf(rng)));

    expect([first.runId, second.runId]).toStrictEqual([expected(), expected()]);
    expect(first.runId).toMatch(/^[0-9a-f]{32}$/u);
    expect(rng).toHaveBeenCalledTimes(2);
    expect(random).not.toHaveBeenCalled();
    expect(PriceRunSchema.parse(first)).toStrictEqual(first);
    // Every tape row reached onStep once and every fetched page onPage.
    expect(h.steps).toStrictEqual(first.steps);
    expect(h.pages.map((page) => page.map((listing) => listing.id))).toStrictEqual([
      ['s4x0', 's4x1', 's4x2'],
      Array.from({ length: 12 }, (_, k) => `s5x${String(k)}`),
    ]);
  });

  it('routes mode exchange to priceExchangeRun with 0 calls, and a throwing priceExchange is upstream at 0 spend', async () => {
    const record = { refName: 'Uncut Skill Gem', tradeTag: null, stackSize: null };
    const input: PricingInput = { ...inputOf([]), mode: 'exchange', exchange: record };
    const rng = vi.fn(() => 'b'.repeat(32));
    const ctx = ctxOf(rng);
    const h = scripted(FIVE, null);
    h.deps.priceExchange.mockReturnValue({
      ok: false,
      error: { reason: 'no-rates', missing: ['exalted'], text: 'no exalted rate' },
    });
    const refused = refusalOf(await runPricing(input, ctx, h.deps));
    expect([refused.kind, refused.spend, refused.steps]).toStrictEqual(['no-rates', NONE, []]);
    expect(h.deps.priceExchange).toHaveBeenCalledWith(record, ctx.ninja);
    expect([h.calls, rng.mock.calls]).toStrictEqual([[], []]);

    const thrown = refusalOf(await runPricing(input, ctxOf(), scripted(FIVE, null).deps));
    expect([thrown.kind, thrown.spend]).toStrictEqual(['upstream', NONE]);
  });
});
