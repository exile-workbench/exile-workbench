// @layer unit. The walk's next search goes out beside an anchor or a quorum page, the run prices as one that
// asks one command at a time, and a guess nobody asked is withdrawn, or in the spend when it was sent.
import { flush } from '@exile-workbench/config/testing';
import {
  ListingIdSchema,
  QueryIdSchema,
  type PriceRun,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { contextOf, inputOf, listingOf, rolledStats } from '../testing/market.ts';
import type { CallError, PricingDeps, RunContext } from '../types.ts';
import { runPricing } from './driver.ts';

const NOW_MS = 1_789_732_800_000;
const FRESH = new Date(NOW_MS).toISOString();
const ME = 'Me#1';

type SearchAnswer = Awaited<ReturnType<PricingDeps['search']>>;
type FetchAnswer = Awaited<ReturnType<PricingDeps['fetch']>>;

type Pace = 'ahead' | 'one at a time';

const ctxOf = (pace: Pace): RunContext =>
  contextOf({
    ownAccounts: [ME],
    nowMs: NOW_MS,
    ...(pace === 'ahead' ? { asksAhead: true as const } : {}),
  });

type Held = { readonly n: number; readonly signal: AbortSignal };

/** Overrides of a call by its 1-based number in its family; null hands it to the market. */
type Script = {
  /** The name of a text's query and listings, by default the order it was first asked in. */
  readonly nameOf?: (text: string, n: number) => string;
  /** Whether every ask of a text is the user's own. */
  readonly isOwn?: (text: string) => boolean;
  readonly search?: (call: Held) => Promise<SearchAnswer | null> | null;
  readonly fetch?: (call: Held) => Promise<FetchAnswer | null> | null;
};

/** A market whose answer is the text's alone, never the order of the asks: `totalOf(text, n)` listings per search. */
const marketOf = (totalOf: (text: string, n: number) => number, script: Script = {}) => {
  const pool = new Map<string, Trade2Listing>();
  const names = new Map<string, number>();
  const named = script.nameOf ?? ((_text: string, n: number): string => String(n));
  const log: string[] = [];
  const texts: string[] = [];
  const calls = { fetches: 0 };
  const answerOf = (text: string): SearchAnswer => {
    const n = names.get(text) ?? names.size + 1;
    names.set(text, n);
    const total = totalOf(text, n);
    const ids = Array.from({ length: Math.min(total, 100) }, (_, k) =>
      ListingIdSchema.parse(`s${named(text, n)}x${String(k)}`),
    );
    for (const [k, id] of ids.entries()) {
      // Every ninth ask is the user's own.
      const account = k % 9 === 8 || script.isOwn?.(text) === true ? ME : 'Seller#2';
      const amount = 100 + Number(named(text, n)) + k;
      pool.set(id, listingOf({ id, amount, currency: 'chaos', indexed: FRESH, account }));
    }
    const answer = { id: QueryIdSchema.parse(`q${named(text, n)}`), result: ids, total };
    return { ok: true, value: { answer, body: text, archived: null, recordId: null } };
  };
  const deps: PricingDeps = {
    search: async (text, signal) => {
      texts.push(text);
      log.push('search');
      const answer = answerOf(text);
      return (await script.search?.({ n: texts.length, signal })) ?? answer;
    },
    fetch: async (_queryId, ids, signal) => {
      calls.fetches += 1;
      log.push('fetch');
      const scripted = await script.fetch?.({ n: calls.fetches, signal });
      log.push('page');
      return (
        scripted ?? {
          ok: true,
          value: {
            listings: ids.flatMap((id) => pool.get(id) ?? []),
            missing: [],
            unasked: [],
            complete: true,
            error: null,
            warnings: [],
            archived: [],
          },
        }
      );
    },
    delay: async () => flush(20),
    gateMs: () => 1000,
    priceExchange: () => {
      throw new Error('a ladder run never prices an exchange line');
    },
    onPage: () => undefined,
    onStep: () => undefined,
    signal: new AbortController().signal,
  };
  return { deps, log, texts };
};

const totals =
  (...list: readonly number[]) =>
  (_text: string, n: number): number =>
    list[n - 1] ?? 0;

const runOf = async (
  deps: PricingDeps,
  pace: Pace,
  stats = rolledStats('explicit.stat_', 5, 20),
): Promise<PriceRun> => {
  const ran = await runPricing(inputOf(stats), ctxOf(pace), deps);
  if (!ran.ok) {
    throw new Error(`the run refused: ${ran.error.error}`);
  }
  return ran.value;
};

const failed = (error: CallError): { readonly ok: false; readonly error: CallError } => ({
  ok: false,
  error,
});
const ABORTED = {
  kind: 'transport',
  cause: 'aborted',
  status: null,
  detail: 'withdrawn',
  retryAfterMs: null,
} as const satisfies CallError;

const refusedFor = (retryAfterMs: number): CallError => ({
  kind: 'refused',
  reason: 'budget',
  retryAfterMs,
  detail: 'bank',
});

/** A run whose stop comes while its first page loads: `page` is what the page then answers. */
const stoppedRun = async (page: FetchAnswer | null, search: NonNullable<Script['search']>) => {
  const stop = new AbortController();
  const market = marketOf(totals(3, 40), {
    search,
    fetch: async () => {
      await flush(5);
      stop.abort();
      return page;
    },
  });
  return runPricing(inputOf(rolledStats('explicit.stat_', 5, 20)), ctxOf('ahead'), {
    ...market.deps,
    signal: stop.signal,
  });
};

/** The bank's queue: a search from the `from`th on waits there until its signal withdraws it. */
const queuedFrom =
  (from: number) =>
  ({ n, signal }: Held): Promise<SearchAnswer> | null =>
    n < from
      ? null
      : new Promise((resolve) => {
          signal.addEventListener(
            'abort',
            () => {
              resolve(failed(ABORTED));
            },
            { once: true },
          );
        });

const never = async <T>(): Promise<T> => new Promise<T>(() => undefined);

describe('ask ahead', () => {
  it('the search after a thin anchor goes out before its page arrives, and the run is the one-at-a-time run', async () => {
    const thin = totals(3, 40);
    const ahead = marketOf(thin);
    const run = await runOf(ahead.deps, 'ahead');
    const plain = marketOf(thin);
    const one = await runOf(plain.deps, 'one at a time');

    expect(plain.log.slice(0, 4)).toEqual(['search', 'fetch', 'page', 'search']);
    expect(ahead.log.slice(0, 3)).toEqual(['search', 'fetch', 'search']);
    expect(ahead.texts).toEqual(plain.texts);
    expect(run).toEqual(one);
  });

  it('a quorum the guess did not expect withdraws a search still at the bank unpaid, and counts one in flight without waiting for it', async () => {
    const quorum = totals(12);
    const queued = marketOf(quorum, { search: queuedFrom(2) });
    const unpaid = await runOf(queued.deps, 'ahead');
    expect(queued.texts).toHaveLength(2);
    expect(unpaid.steps.map((step) => step.verdict)).toEqual(['quorum']);
    expect(unpaid.spend).toEqual({ searches: 1, fetches: 1 });

    const flying = marketOf(quorum, { search: async ({ n }) => (n === 2 ? never() : null) });
    const paid = await runOf(flying.deps, 'ahead');
    expect(paid.spend).toEqual({ searches: 2, fetches: 1 });
    expect({ ...paid, spend: unpaid.spend }).toEqual(unpaid);
  });

  it('a 429 on the page ends the run rate-limited with the search in flight in its spend, and a refused guess the walk asks is waited and sent again', async () => {
    const limited: CallError = {
      kind: 'trade-error',
      status: 429,
      code: null,
      message: 'slow',
      class: 'rate-limited',
    };
    const stopped = marketOf(totals(3, 40), {
      fetch: async () => Promise.resolve(failed(limited)),
      search: async ({ n }) => (n === 2 ? never() : null),
    });
    const ran = await runPricing(
      inputOf(rolledStats('explicit.stat_', 5, 20)),
      ctxOf('ahead'),
      stopped.deps,
    );
    expect(ran).toMatchObject({
      ok: false,
      error: { kind: 'rate-limited', spend: { searches: 2, fetches: 1 } },
    });

    const refused = marketOf(totals(3, 40), {
      search: async ({ n }) => (n === 2 ? Promise.resolve(failed(refusedFor(30_000))) : null),
    });
    const run = await runOf(refused.deps, 'ahead');
    expect(refused.texts[2]).toBe(refused.texts[1]);
    expect(run.status).toBe('ok');
    expect(run.spend.searches).toBe(2);
  });

  it('a run stopped while its page loads counts the withdrawn guess, for the caller takes withdrawn calls out itself', async () => {
    const ran = await stoppedRun(failed(ABORTED), queuedFrom(2));
    expect(ran).toMatchObject({
      ok: false,
      error: { kind: 'stopping', spend: { searches: 2, fetches: 1 } },
    });
  });

  it("a page and a guess both refused at the bank price as they do one at a time: the guess is asked again, the one wait is the page's", async () => {
    const bank = (): Script => ({
      fetch: async ({ n }) => (n === 1 ? Promise.resolve(failed(refusedFor(32_000))) : null),
      // The guess is refused beside the page; asked after the page's wait, the search is let out.
      search: async ({ n }) => (n === 2 ? Promise.resolve(failed(refusedFor(35_000))) : null),
    });
    const ahead = await runOf(marketOf(totals(3, 40), bank()).deps, 'ahead');
    expect(ahead.status).toBe('ok');
    expect(ahead.spend.searches).toBe(2);
  });

  it('a run stopped while its page waits ends stopping though its guess has answered', async () => {
    const ran = await stoppedRun(null, async ({ signal }) =>
      signal.aborted ? Promise.resolve(failed(ABORTED)) : null,
    );
    expect(ran).toMatchObject({ ok: false, error: { kind: 'stopping' } });
  });

  it("a rare jewel's next subset is asked beside each subset's page, and nothing beside the page of the whole jewel", async () => {
    const input = inputOf(rolledStats('explicit.stat_', 4, 20));
    const jewel = { ...input, item: { ...input.item, category: 'Jewel', itemClass: 'Jewels' } };
    const thin = marketOf(totals(2, 9, 9, 9, 9));
    const ran = await runPricing(jewel, ctxOf('ahead'), thin.deps);
    expect(ran).toMatchObject({ ok: true, value: { status: 'ok', spend: { searches: 5 } } });
    expect(thin.log.slice(0, 5)).toEqual(['search', 'search', 'fetch', 'search', 'page']);
    expect(thin.texts).toHaveLength(5);

    // 5 matches the page of which prices nothing: the subsets follow, still with no guess beside that page.
    for (const isOwn of [false, true]) {
      const whole = marketOf(totals(5, 9, 9, 9, 9), { isOwn: () => isOwn });
      await runPricing(jewel, ctxOf('ahead'), whole.deps);
      expect(whole.log.slice(0, 3)).toEqual(['search', 'fetch', 'page']);
    }
  });

  it("the count oracle's page and the final page are followed by no guess", async () => {
    // Rung 0 at 12 with own asks and too few strangers is no quorum; the oracle asks, then the drop.
    const oracle = marketOf(totals(7, 113, 40));
    const run = await runOf(oracle.deps, 'ahead');
    const at = run.steps.findIndex((step) => step.kind === 'oracle');
    expect(run.steps.map((step) => step.kind)).toEqual(['rung0', 'oracle', 'drop']);
    expect(at).toBe(1);
    expect(oracle.log).toEqual([
      'search',
      'fetch',
      'search',
      'page',
      'fetch',
      'page',
      'search',
      'fetch',
      'page',
    ]);
  });

  it('over 200 markets the whole run is that of the one-at-a-time run, but for at most one search more in the spend', async () => {
    const hashOf = (text: string, seed: number): number => {
      let hash = seed * 2_654_435_761;
      for (const char of text) {
        hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16_777_619);
      }
      return hash >>> 0;
    };
    const bands = [0, 0, 2, 4, 6, 9, 12, 15, 40, 60];
    let guessedInVain = 0;
    for (let seed = 1; seed <= 200; seed += 1) {
      const market = () =>
        marketOf((text) => bands[hashOf(text, seed) % bands.length] ?? 0, {
          // Named by the text, not by the order a guess moves; one page in six is own asks alone.
          nameOf: (text) => String(hashOf(text, seed + 7) % 100_000),
          isOwn: (text) => hashOf(text, seed + 13) % 6 === 0,
        });
      const stats = rolledStats(
        seed % 3 === 0 ? 'implicit.stat_' : 'explicit.stat_',
        3 + (seed % 5),
        20,
      );
      const run = await runOf(market().deps, 'ahead', stats);
      const one = await runOf(market().deps, 'one at a time', stats);
      const more = run.spend.searches - one.spend.searches;
      expect([0, 1], `seed ${String(seed)}`).toContain(more);
      guessedInVain += more;
      expect({ ...run, spend: one.spend }, `seed ${String(seed)}`).toEqual(one);
      expect(run.spend.fetches, `seed ${String(seed)}`).toBe(one.spend.fetches);
    }
    expect(guessedInVain).toBeGreaterThan(0);
  });
});
