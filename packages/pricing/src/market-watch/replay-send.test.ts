// @layer unit (fake deps, the fake delay resolves at once). S12b R25, R8, AC4, AC5, AC11: the replay send.
import { describe, expect, it } from 'vitest';
import { readFixture } from '@exile-workbench/config/testing';
import {
  ListingIdSchema,
  parseJson,
  PriceRunSchema,
  QueryIdSchema,
  type ListingId,
  type Result,
} from '@exile-workbench/contracts';
import { summarise } from '../band/summarise.ts';
import { listingOf, ratesOf } from '../testing/market.ts';
import { asksOf, currencyAsked, siteMarket, tradeOf } from '../testing/site-market.ts';
import type { CallError, Refused, Trade2FetchOutcome, Trade2SearchResult } from '../types.ts';

type SearchAnswer = Result<Trade2SearchResult, CallError>;
type FetchAnswer = Result<Trade2FetchOutcome, CallError>;
import { sendReplay, type ReplayDeps, type ReplayPricing } from './replay-send.ts';

const QUERY = QueryIdSchema.parse('q1');
/** Every listing below asks 1 exalted, worth less than 1 of any other main currency: no sweep (S4 R48). */
const PRICING = (): ReplayPricing => ({
  game: 'poe2',
  nowMs: 0,
  rates: ratesOf({ divine: 60, exalted: 0.27 }),
  ownAccounts: [],
});
const AMULET_BODY =
  '{"query":{"status":{"option":"securable"},"filters":{"type_filters":{"filters":{"category":{"option":"accessory.amulet"}}}}},"sort":{"price":"asc"}}';

/** S4 R48's case: the site puts 60 asks of 1 chaos before the 40 of 1 exalted. */
const amulets = () => [
  ...asksOf('c', 60, { amount: 1, currency: 'chaos' }),
  ...asksOf('e', 40, { amount: 1, currency: 'exalted' }),
];

const depsWith = (trade: Pick<ReplayDeps, 'search' | 'fetch'>): ReplayDeps => ({
  search: trade.search,
  fetch: trade.fetch,
  delay: async () => Promise.resolve(),
  gateMs: () => 1000,
  signal: new AbortController().signal,
});

const idsOf = (n: number): ListingId[] =>
  Array.from({ length: n }, (_, i) => ListingIdSchema.parse(`id${String(i).padStart(2, '0')}`));

/** The ring run's stored body, its top-level members swapped and spaced as no serializer writes them. */
const oddBody = (): string => {
  const ring = parseJson(
    readFixture('packages/contracts/fixtures/price/run-ring.json'),
    PriceRunSchema,
    'PriceRun',
  );
  if (!ring.ok || ring.value.queryBody === null) {
    throw new Error('run-ring.json holds no queryBody');
  }
  const text = ring.value.queryBody;
  // {"query":Q,"sort":S} -> { "sort" : S ,  "query":Q }
  const q = text.slice('{"query":'.length, text.lastIndexOf(',"sort":'));
  const s = text.slice(text.lastIndexOf(',"sort":') + ',"sort":'.length, -1);
  return `{ "sort" : ${s} ,\n  "query":${q}}`;
};

const budget = (retryAfterMs: number | null, detail = 'background-wait'): Refused => ({
  kind: 'refused',
  reason: 'budget',
  retryAfterMs,
  detail,
});

const searchAnswer = (n: number, body: string): SearchAnswer => ({
  ok: true,
  value: {
    answer: { id: QUERY, result: idsOf(n), total: n },
    body,
    archived: null,
    recordId: null,
  },
});

const fetchAnswer = (
  ids: readonly ListingId[],
  rest: { readonly unasked?: readonly ListingId[]; readonly error?: Refused | null } = {},
): FetchAnswer => ({
  ok: true,
  value: {
    listings: ids.map((id) => listingOf({ id, amount: 1, currency: 'exalted' })),
    missing: [],
    unasked: rest.unasked ?? [],
    complete: (rest.error ?? null) === null,
    error: rest.error ?? null,
    warnings: [],
    archived: [],
  },
});

type Recorder = {
  readonly deps: ReplayDeps;
  readonly searches: string[];
  readonly fetches: (readonly ListingId[])[];
  readonly delays: number[];
};

const recorder = (searches: readonly SearchAnswer[], fetches: readonly FetchAnswer[]): Recorder => {
  const sq = [...searches];
  const fq = [...fetches];
  const r: Recorder = {
    searches: [],
    fetches: [],
    delays: [],
    deps: {
      search: async (text) => {
        r.searches.push(text);
        const next = sq.shift();
        if (next === undefined) {
          throw new Error('an unscripted search');
        }
        return Promise.resolve(next);
      },
      fetch: async (_queryId, ids) => {
        r.fetches.push(ids);
        const next = fq.shift();
        if (next === undefined) {
          throw new Error('an unscripted fetch');
        }
        return Promise.resolve(next);
      },
      delay: async (ms) => {
        r.delays.push(ms);
        return Promise.resolve();
      },
      gateMs: () => 1000,
      signal: new AbortController().signal,
    },
  };
  return r;
};

describe('replay send', () => {
  it('a queryBody with a key order and white space no serializer produces reaches the fake search byte for byte', async () => {
    const body = oddBody();
    const r = recorder([searchAnswer(0, body)], []);
    const sent = await sendReplay(body, PRICING(), r.deps);
    expect(sent.ok).toBe(true);
    expect(r.searches).toEqual([body]);
    expect(r.fetches).toEqual([]);
  });

  it('a search answering 25 ids hands exactly the first 20 to one fetch call and sends no second search', async () => {
    const body = oddBody();
    const r = recorder([searchAnswer(25, body)], [fetchAnswer(idsOf(20))]);
    const sent = await sendReplay(body, PRICING(), r.deps);
    expect(r.searches).toHaveLength(1);
    expect(r.fetches).toEqual([idsOf(20)]);
    expect(sent.ok ? [sent.value.fetches, sent.value.listings.length] : []).toEqual([1, 20]);
  });

  it('a first fetch chunk refused with retryAfterMs 60000 waits once on the fake delay and fetches only the unasked ids, and refused twice answers Err bank-refused', async () => {
    const body = oddBody();
    const all = idsOf(20);
    const once = recorder(
      [searchAnswer(20, body)],
      [
        fetchAnswer(all.slice(0, 10), { unasked: all.slice(10), error: budget(60_000) }),
        fetchAnswer(all.slice(10)),
      ],
    );
    const waited = await sendReplay(body, PRICING(), once.deps);
    expect(once.delays).toEqual([60_000]);
    expect(once.fetches).toEqual([all, all.slice(10)]);
    expect(waited.ok ? waited.value.listings.length : 0).toBe(20);

    const twice = recorder(
      [searchAnswer(20, body)],
      [
        fetchAnswer([], { unasked: all, error: budget(60_000) }),
        fetchAnswer([], { unasked: all, error: budget(60_000) }),
      ],
    );
    const refused = await sendReplay(body, PRICING(), twice.deps);
    expect(twice.delays).toEqual([60_000]);
    expect(refused).toMatchObject({ ok: false, error: { kind: 'bank-refused' } });

    // The search itself refused: no paid call came before it, so no wait (S4 R44), a bank refusal.
    const first = recorder([{ ok: false, error: budget(60_000) }], []);
    expect(await sendReplay(body, PRICING(), first.deps)).toMatchObject({
      ok: false,
      error: { kind: 'bank-refused' },
    });
    const off = recorder([{ ok: false, error: budget(3_600_000, 'background-off') }], []);
    expect(await sendReplay(body, PRICING(), off.deps)).toMatchObject({
      ok: false,
      error: { kind: 'off' },
    });
    expect(first.delays).toEqual([]);
  });

  it('a replay of the amulet case is swept as its source run was: both price at 1 exalted, the stored body first and the sweep on the tape and the spend', async () => {
    const trade = tradeOf(siteMarket(amulets));
    const sent = await sendReplay(AMULET_BODY, PRICING(), depsWith(trade));
    const page = sent.ok ? sent.value : null;
    expect(
      trade.commands.map((c) => (c.kind === 'search' ? currencyAsked(c.body) : c.kind)),
    ).toEqual([null, 'fetch', 'exalted', 'fetch']);
    expect(trade.commands[0]).toMatchObject({ text: AMULET_BODY });
    expect(page?.sweeps.map((row) => [row.kind, row.currency, row.total])).toEqual([
      ['currency-sweep', 'exalted', 40],
    ]);
    expect([page?.fetches, page?.unchecked]).toEqual([2, []]);
    expect(summarise(page?.listings ?? [], PRICING()).band?.low).toBeCloseTo(0.27, 10);

    const poe1 = tradeOf(siteMarket(amulets));
    await sendReplay(AMULET_BODY, { ...PRICING(), game: 'poe1' }, depsWith(poe1));
    expect(poe1.commands).toHaveLength(2);
  });

  it('a sweep the bank refuses, or one that fails, is a miss, never an unswept price', async () => {
    const market = siteMarket(amulets);
    const failing = (error: CallError) =>
      tradeOf((command) =>
        command.kind === 'search' && currencyAsked(command.body) !== null
          ? { ok: false, error }
          : market(command),
      );
    const refused = await sendReplay(AMULET_BODY, PRICING(), depsWith(failing(budget(3_600_000))));
    expect(refused).toMatchObject({ ok: false, error: { kind: 'bank-refused' } });
    const broken: CallError = {
      kind: 'trade-error',
      status: 400,
      code: null,
      message: 'no',
      class: 'query',
    };
    expect(await sendReplay(AMULET_BODY, PRICING(), depsWith(failing(broken)))).toMatchObject({
      ok: false,
      error: { kind: 'trade-error' },
    });
  });
});
