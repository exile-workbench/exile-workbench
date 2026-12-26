// Test kit of the search door's unit tests: the trade-search fixture, a fake trade client scripted per grant, an
// in-memory row port and a fake clock. No request leaves the process.
import { readFixture } from '@exile-workbench/config/testing';
import {
  AgentSearchRequestSchema,
  LeagueIdSchema,
  parseJsonText,
  RatesSchema,
  Trade2ListingSchema,
  Trade2SearchAnswerSchema,
  type AgentSearchAnswer,
  type AgentSearchRequest,
  type Game,
  type Trade2Listing,
  type Trade2SearchAnswer,
} from '@exile-workbench/contracts';
import { z } from 'zod';
import { createFakeClock, type FakeClock } from '../../testing/fake-clock.ts';
import type { ClientError, FetchInput, SearchInput } from '../../client/types.ts';
import type { AgentArchiveLine } from '../archive-line.ts';
import { createHourCounter } from '../hour-counters.ts';
import { toAgentAnswer, type AgentDoorOutcome } from '../refusal.ts';
import type { AgentSearchRows } from './deps.ts';
import { readAgentBody } from '../strict-body.ts';
import { runAgentSearch, type AgentSearchDeps } from './index.ts';
import type { SearchSender } from './fresh.ts';
import type { SearchRow } from './replay-plan.ts';

const jsonOf = (text: string): unknown => {
  const parsed = parseJsonText(text);
  if (!parsed.ok) {
    throw new Error(parsed.error);
  }
  return parsed.value;
};

type Body = Record<string, unknown>;
const Body: z.ZodType<Body> = z.record(z.string(), z.unknown());

export type SearchFixture = {
  readonly request: Body;
  readonly upstream: {
    readonly search: unknown;
    readonly fetch: { readonly result: unknown[] };
    readonly fetchPage: { readonly result: unknown[] };
  };
  readonly ratesLookup: { readonly divine: number };
  readonly response: Body;
  readonly partialResponse: Body;
  readonly weightedRequest: Body;
  readonly nearRequest: Body;
};

const FixtureSchema: z.ZodType<SearchFixture> = z.object({
  request: Body,
  upstream: z.object({
    search: z.unknown(),
    fetch: z.object({ result: z.array(z.unknown()) }),
    fetchPage: z.object({ result: z.array(z.unknown()) }),
  }),
  ratesLookup: z.object({ divine: z.number() }),
  response: Body,
  partialResponse: Body,
  weightedRequest: Body,
  nearRequest: Body,
});

export const searchFixture = (): SearchFixture =>
  FixtureSchema.parse(
    jsonOf(readFixture('packages/contracts/fixtures/agent/agent-trade-search.json')),
  );

export const withoutComment = (o: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(o).filter(([k]) => k !== 'comment'));

export const parseRequest = (o: Record<string, unknown>): AgentSearchRequest => {
  const read = readAgentBody(JSON.stringify(o), AgentSearchRequestSchema, 'search');
  if (!read.ok) {
    throw new Error(read.failure.text);
  }
  return read.value;
};

/** The fixture's fetched entries, the search's third id's page included. */
export const entriesOf = (fx: SearchFixture): readonly Trade2Listing[] =>
  [...fx.upstream.fetch.result, ...fx.upstream.fetchPage.result].map((e) =>
    Trade2ListingSchema.parse(e),
  );

export const CANARY = 'POESESSID-canary-0123456789abcdef';

export type Grant = 'grant' | 'hold' | { readonly refused: ClientError };

export const refusedBudget = (retryAfterMs: number): Grant => ({
  refused: { kind: 'refused', reason: 'budget', retryAfterMs, detail: 'gated' },
});

type Sent = { search: number; fetch: number; withdrawn: number };
type Script = { readonly search: Grant[]; readonly fetch: Grant[] };

type Counts = { readonly note: (kind: keyof Sent) => void; readonly script: Script };

const withdrawnError = (): ClientError => ({
  kind: 'transport',
  cause: 'aborted',
  status: null,
  detail: 'withdrawn',
  retryAfterMs: null,
});

/** Each call takes the next scripted grant; `hold` waits until its acquire signal withdraws it. */
const grantOf = async (
  kind: 'search' | 'fetch',
  input: SearchInput | FetchInput,
  counts: Counts,
): Promise<ClientError | null> => {
  const next = counts.script[kind].shift() ?? 'grant';
  if (next === 'hold') {
    return new Promise((resolve) => {
      input.acquireSignal?.addEventListener('abort', () => {
        counts.note('withdrawn');
        resolve(withdrawnError());
      });
    });
  }
  if (next !== 'grant') {
    return next.refused;
  }
  input.onGranted?.();
  counts.note(kind);
  return null;
};

const fakeTrade = (
  counts: Counts,
  upstream: { readonly search: Trade2SearchAnswer; readonly entries: readonly Trade2Listing[] },
): SearchSender => ({
  search: async (input) => {
    const error = await grantOf('search', input, counts);
    return error === null
      ? {
          ok: true,
          value: { answer: upstream.search, body: input.body, archived: null, recordId: 'rec-1' },
          archived: null,
        }
      : { ok: false, error, archived: null };
  },
  fetch: async (input) => {
    const error = await grantOf('fetch', input, counts);
    if (error !== null) {
      return { ok: false, error, archived: null };
    }
    const listings = input.ids.flatMap((id) => upstream.entries.filter((e) => e.id === id));
    const outcome = { listings, missing: [], unasked: [], complete: true, error: null };
    return { ok: true, value: { ...outcome, warnings: [], archived: [] }, archived: null };
  },
});

type StoreState = { unwritable: string | null; failReads: boolean };

/** Newest first, as the store answers. */
const anchors = (rows: readonly SearchRow[], keep: (r: SearchRow) => boolean): SearchRow[] =>
  rows.filter((r) => r.resultIds !== null && keep(r)).reverse();

const fakeRows = (rows: SearchRow[], state: StoreState): AgentSearchRows => ({
  insert: async (row) => {
    rows.push({ ...row, id: rows.length + 1 });
    return Promise.resolve({ ok: true, value: rows.length });
  },
  newestAnchor: ({ league, sinceTs, queryHash }) =>
    state.failReads
      ? { ok: false, error: { code: 'store.read', detail: 'closed' } }
      : {
          ok: true,
          value:
            anchors(
              rows,
              (r) => r.league === league && r.queryHash === queryHash && r.ts >= sinceTs,
            )[0] ?? null,
        },
  newestNear: ({ league, sinceTs, shapeHash, limit }) => ({
    ok: true,
    value: anchors(
      rows,
      (r) => r.league === league && r.shapeHash === shapeHash && r.ts >= sinceTs,
    ).slice(0, limit),
  }),
  rowsOf: (rootId) => ({
    ok: true,
    value: rows.filter((r) => r.id === rootId || r.replayOf === rootId).reverse(),
  }),
});

export type Harness = {
  readonly deps: AgentSearchDeps;
  readonly clock: FakeClock;
  readonly rows: SearchRow[];
  readonly lines: AgentArchiveLine[];
  readonly sent: Sent;
  readonly script: Script;
  readonly state: StoreState;
  readonly run: (
    request: AgentSearchRequest,
    signal?: AbortSignal,
  ) => Promise<AgentDoorOutcome<AgentSearchAnswer>>;
};

export const harness = (
  fx: SearchFixture,
  game: Game = 'poe1',
  opts: { readonly league?: string | null } = {},
): Harness => {
  const clock = createFakeClock({ monoMs: 1000, wallMs: 1_800_000_000_000 });
  const rows: SearchRow[] = [];
  const lines: AgentArchiveLine[] = [];
  const sent: Sent = { search: 0, fetch: 0, withdrawn: 0 };
  const script: Script = { search: [], fetch: [] };
  const state: StoreState = { unwritable: null, failReads: false };
  const counter = () =>
    createHourCounter({ windowMs: 3_600_000, max: 10_000, now: clock.mono.now });
  const deps: AgentSearchDeps = {
    game,
    league: opts.league === null ? null : LeagueIdSchema.parse(opts.league ?? 'Allflame'),
    trade: fakeTrade(
      {
        note: (kind) => {
          sent[kind] += 1;
        },
        script,
      },
      { search: Trade2SearchAnswerSchema.parse(fx.upstream.search), entries: entriesOf(fx) },
    ),
    store: fakeRows(rows, state),
    unwritable: () => state.unwritable,
    rates: () => RatesSchema.parse({ divine: fx.ratesLookup.divine }),
    counters: { search: counter(), fetch: counter() },
    archive: (line) => lines.push(line),
    clock: { mono: clock.mono, wall: clock.wall },
    gateMs: () => 60_000,
    secrets: () => [CANARY],
    stop: new AbortController().signal,
    inFlight: new Map(),
    log: { warn: () => undefined },
  };
  const run: Harness['run'] = async (request, signal = new AbortController().signal) =>
    runAgentSearch(deps, request, signal);
  return { deps, clock, rows, lines, sent, script, state, run };
};

export const answerOf = async (
  p: Promise<AgentDoorOutcome<AgentSearchAnswer>>,
): Promise<AgentSearchAnswer> => {
  const outcome = await p;
  if (!outcome.ok) {
    throw new Error(toAgentAnswer(outcome.failure).body.error);
  }
  return outcome.answer;
};

/** The same body with every object's keys in reverse order. */
export const reversed = (value: unknown): Record<string, unknown> => {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) {
      return v.map(walk);
    }
    return typeof v === 'object' && v !== null
      ? Object.fromEntries(
          Object.entries(v)
            .reverse()
            .map(([k, x]) => [k, walk(x)]),
        )
      : v;
  };
  return Body.parse(walk(value));
};

export const online = (request: Record<string, unknown>, game?: Game): AgentSearchRequest =>
  parseRequest({
    ...request,
    query: { query: { status: { option: 'online' }, type: 'Opal Ring' } },
    ...(game === undefined ? {} : { game }),
  });
