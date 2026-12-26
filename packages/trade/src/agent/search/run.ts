// S34 R8, R12, R13, R15, R17: one search call carried out on its plan: a stored page, an empty page, a page fetch or a
// fresh search, each writing its one `agent_searches` row.
import {
  parseJson,
  QueryIdSchema,
  Trade2ListingSchema,
  type AgentSearchAnswer,
  type AgentSearchListing,
  type Result,
  type Spend,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import { z } from 'zod';
import { SEND_ABORT } from '../../client/send-timed.ts';
import { AGENT_DEADLINE_MS } from '../deadline.ts';
import type { AgentFailure } from '../refusal.ts';
import type { Ask, AgentSearchDeps, SearchOutcome, Sending, StoreError } from './deps.ts';
import { failureOf, fetchErrorOf, sendFetch, sendSearch } from './fresh.ts';
import { listingRow } from './listing-row.ts';
import { isNear } from './near.ts';
import { replayPlan, type Anchor, type SearchRow, type SearchRowDraft } from './replay-plan.ts';

export const SEARCH_PATH = '/v1/agent/trade/search';
const MINUTE_MS = 60_000;
/** How many same-shape anchors the near rule compares, newest first. */
const NEAR_CANDIDATES = 20;

export const DEADLINE: AgentFailure = Object.freeze({
  kind: 'deadline',
  path: SEARCH_PATH,
  seconds: AGENT_DEADLINE_MS.search / 1000,
});

export const fail = (failure: AgentFailure, spend?: Spend): SearchOutcome =>
  spend === undefined ? { ok: false, failure } : { ok: false, failure, spend };

const storeClosed = (deps: AgentSearchDeps, reason: string): SearchOutcome =>
  fail({ kind: 'store-closed', game: deps.game, reason });

const ctxOf = (deps: AgentSearchDeps) => ({
  game: deps.game,
  gateMs: deps.gateMs,
  secrets: deps.secrets(),
});

const rowsOfListings = (
  deps: AgentSearchDeps,
  listings: readonly Trade2Listing[],
): AgentSearchListing[] => {
  const rates = deps.rates();
  return listings.map((entry) => listingRow(entry, rates));
};

/** A stored page's entries; null when they no longer parse (the page is fetched again). */
const storedListings = (text: string | null): readonly Trade2Listing[] | null => {
  const parsed =
    text === null ? null : parseJson(text, z.array(Trade2ListingSchema), 'AgentSearchRow.listings');
  return parsed?.ok === true ? parsed.value : null;
};

type RowRest = Omit<
  SearchRowDraft,
  'ts' | 'league' | 'queryHash' | 'shapeHash' | 'query' | 'top' | 'offset' | 'purpose' | 'build'
>;

/** R17: one row per call, never updated; a failed insert costs the replay, never the answer (R8). */
const writeRow = async (deps: AgentSearchDeps, ask: Ask, row: RowRest): Promise<void> => {
  const written = await deps.store.insert({
    ts: ask.now,
    league: ask.league,
    queryHash: ask.queryHash,
    shapeHash: ask.shapeHash,
    query: ask.canonical,
    top: ask.top,
    offset: ask.offset,
    purpose: ask.request.purpose,
    build: ask.request.build ?? null,
    ...row,
  });
  if (!written.ok) {
    deps.log.warn({ event: 'agent-search-row-failed', code: written.error.code });
  }
};

export type AnswerBase = {
  readonly queryId: string | null;
  readonly total: number | null;
  readonly idsAvailable: number;
};

type AnswerRest = Omit<
  AgentSearchAnswer,
  'ok' | 'league' | 'queryId' | 'total' | 'offset' | 'idsAvailable'
>;

export const answerOf = (ask: Ask, base: AnswerBase, rest: AnswerRest): SearchOutcome => {
  const queryId = QueryIdSchema.safeParse(base.queryId);
  return queryId.success
    ? {
        ok: true,
        answer: {
          ok: true,
          league: ask.league,
          queryId: queryId.data,
          total: base.total,
          offset: ask.offset,
          idsAvailable: base.idsAvailable,
          ...rest,
        },
      }
    : fail({ kind: 'egress', what: 'the search answered no query id' });
};

/** The members every replay of `anchor` carries forward. */
const replayed = (ask: Ask, anchor: Anchor, ids: readonly string[]) =>
  ({
    queryId: anchor.row.queryId,
    total: anchor.row.total,
    idsAvailable: ids.length,
    cached: true,
    ageMinutes: Math.max(0, Math.floor((ask.now - anchor.row.ts) / MINUTE_MS)),
    match: anchor.match,
  }) as const;

/** A replay of `anchor` as the answer: what it carries forward, and `rest`. */
const replayAnswer = (
  ask: Ask,
  { anchor, ids }: { readonly anchor: Anchor; readonly ids: readonly string[] },
  rest: Omit<AnswerRest, 'cached' | 'ageMinutes' | 'match'>,
): SearchOutcome => {
  const { queryId, total, idsAvailable, ...base } = replayed(ask, anchor, ids);
  return answerOf(ask, { queryId, total, idsAvailable }, { ...base, ...rest });
};

const parsedQuery = (text: string): unknown => {
  const parsed = parseJson(text, z.unknown(), 'AgentSearchRow.query');
  return parsed.ok ? parsed.value : null;
};

/** R12: the anchor of (league, key), else R13's near anchor of the same shape. */
const anchorOf = (deps: AgentSearchDeps, ask: Ask): Result<Anchor | null, StoreError> => {
  if (ask.maxAgeMinutes === 0) {
    return { ok: true, value: null };
  }
  const window = { league: ask.league, sinceTs: ask.now - ask.maxAgeMinutes * MINUTE_MS };
  const exact = deps.store.newestAnchor({ ...window, queryHash: ask.queryHash });
  if (!exact.ok) {
    return exact;
  }
  if (exact.value !== null) {
    return { ok: true, value: { row: exact.value, match: 'exact' } };
  }
  if (ask.shapeHash === null) {
    return { ok: true, value: null };
  }
  const near = deps.store.newestNear({
    ...window,
    shapeHash: ask.shapeHash,
    limit: NEAR_CANDIDATES,
  });
  if (!near.ok) {
    return near;
  }
  const row = near.value.find((r) => isNear(parsedQuery(r.query), ask.request.query));
  return { ok: true, value: row === undefined ? null : { row, match: 'near' } };
};

type Fetched =
  | { readonly ok: true; readonly entries: readonly Trade2Listing[] }
  | { readonly ok: false; readonly text: string };

/** A fetched page in the answer: a refused fetch is partial, with no rows. */
const pageOf = (
  deps: AgentSearchDeps,
  fetched: Fetched,
): Pick<AnswerRest, 'partial' | 'fetchError' | 'listings'> =>
  fetched.ok
    ? { partial: false, listings: rowsOfListings(deps, fetched.entries) }
    : { partial: true, fetchError: fetched.text, listings: [] };

type Call = { readonly deps: AgentSearchDeps; readonly ask: Ask; readonly sending: Sending };

const sendOptions = (call: Call, onGranted: () => void) => ({
  league: call.ask.league,
  stop: call.deps.stop,
  withdraw: call.sending.withdraw,
  onGranted,
});

const fetchPage = async (
  call: Call,
  page: {
    readonly queryId: string;
    readonly ids: readonly string[];
    readonly parentId: string | null;
  },
): Promise<Fetched> => {
  const { deps, sending } = call;
  const sent = await sendFetch(
    deps.trade,
    page,
    sendOptions(call, () => {
      sending.progress.fetchSent();
      deps.counters.fetch.add();
    }),
  );
  if (sent.ok) {
    return { ok: true, entries: sent.value };
  }
  // Past the deadline the fetch's refusal is the deadline's (R7).
  const failure =
    sending.withdraw.reason === SEND_ABORT.timeout
      ? DEADLINE
      : failureOf(sent.error, 'fetch', ctxOf(deps));
  return { ok: false, text: fetchErrorOf(failure) };
};

const unwritableOf = (deps: AgentSearchDeps): SearchOutcome | null => {
  const reason = deps.unwritable();
  return reason === null ? null : storeClosed(deps, reason);
};

/** R12: a page fetch over an anchor, no search; a refused fetch answers partial with nothing paid. */
const replayFetch = async (
  call: Call,
  plan: { readonly anchor: Anchor; readonly ids: readonly string[] },
): Promise<SearchOutcome> => {
  const { deps, ask, sending } = call;
  const fetched = await fetchPage(call, {
    queryId: plan.anchor.row.queryId ?? '',
    ids: plan.ids.slice(ask.offset, ask.offset + ask.top),
    parentId: null,
  });
  const spend = { searches: 0, fetches: fetched.ok || sending.progress.read().fetchSent ? 1 : 0 };
  await writeRow(deps, ask, {
    queryId: plan.anchor.row.queryId,
    total: plan.anchor.row.total,
    resultIds: null,
    listings: fetched.ok ? JSON.stringify(fetched.entries) : null,
    fetchError: fetched.ok ? null : fetched.text,
    replayOf: plan.anchor.row.id,
    match: plan.anchor.match,
    searches: 0,
    fetches: spend.fetches,
  });
  return replayAnswer(ask, plan, {
    replayOf: plan.anchor.row.id,
    spend,
    ...pageOf(deps, fetched),
  });
};

/** A pure replay (a stored page, or an empty page past the ids): spends nothing. */
const pureReplay = async (
  deps: AgentSearchDeps,
  ask: Ask,
  plan: {
    readonly anchor: Anchor;
    readonly ids: readonly string[];
    readonly from: SearchRow;
    readonly entries: readonly Trade2Listing[];
  },
): Promise<SearchOutcome> => {
  await writeRow(deps, ask, {
    queryId: plan.anchor.row.queryId,
    total: plan.anchor.row.total,
    resultIds: null,
    listings: null,
    fetchError: null,
    replayOf: plan.from.id,
    match: plan.anchor.match,
    searches: 0,
    fetches: 0,
  });
  return replayAnswer(ask, plan, {
    replayOf: plan.from.id,
    spend: { searches: 0, fetches: 0 },
    partial: false,
    listings: rowsOfListings(deps, plan.entries),
  });
};

/** R15: one search, then one fetch of `ids[offset, offset + top)`; a refused fetch after the paid search answers partial. */
const freshSearch = async (call: Call): Promise<SearchOutcome> => {
  const { deps, ask, sending } = call;
  const searched = await sendSearch(
    deps.trade,
    ask.canonical,
    sendOptions(call, () => {
      sending.progress.searchSent();
      deps.counters.search.add();
    }),
  );
  if (!searched.ok) {
    return fail(failureOf(searched.error, 'search', ctxOf(deps)));
  }
  const found = searched.value;
  sending.progress.searched(found);
  const pageIds = found.ids.slice(ask.offset, ask.offset + ask.top);
  const noPage = pageIds.length === 0 || found.queryId === null;
  const fetched: Fetched = noPage
    ? { ok: true, entries: [] }
    : await fetchPage(call, {
        queryId: found.queryId,
        ids: pageIds,
        parentId: found.recordId,
      });
  // A fetch that answered was sent, whether or not the bank's grant hook ran.
  const sentFetch = !noPage && (fetched.ok || sending.progress.read().fetchSent);
  const spend = { searches: 1, fetches: sentFetch ? 1 : 0 };
  await writeRow(deps, ask, {
    queryId: found.queryId,
    total: found.total,
    resultIds: JSON.stringify(found.ids),
    listings: fetched.ok ? JSON.stringify(fetched.entries) : null,
    fetchError: fetched.ok ? null : fetched.text,
    replayOf: null,
    match: null,
    searches: 1,
    fetches: spend.fetches,
  });
  return answerOf(
    ask,
    { queryId: found.queryId, total: found.total, idsAvailable: found.ids.length },
    {
      cached: false,
      ageMinutes: 0,
      spend,
      ...pageOf(deps, fetched),
    },
  );
};

/** R12-R15: the call's plan over the archive's rows, carried out. */
export const answerPlan = async (call: Call): Promise<SearchOutcome> => {
  const { deps, ask } = call;
  const anchor = anchorOf(deps, ask);
  if (!anchor.ok) {
    return storeClosed(deps, anchor.error.detail ?? anchor.error.code);
  }
  const family = anchor.value === null ? null : deps.store.rowsOf(anchor.value.row.id);
  if (family?.ok === false) {
    return storeClosed(deps, family.error.detail ?? family.error.code);
  }
  const plan = replayPlan({
    anchor: anchor.value,
    family: family?.value ?? [],
    offset: ask.offset,
    top: ask.top,
  });
  if (plan.kind === 'empty') {
    return pureReplay(deps, ask, { ...plan, from: plan.anchor.row, entries: [] });
  }
  const entries = plan.kind === 'page' ? storedListings(plan.page.listings) : null;
  if (plan.kind === 'page' && entries !== null) {
    return pureReplay(deps, ask, { ...plan, from: plan.page, entries });
  }
  // R8: a call that would send answers the store row first while the store is not writable.
  const closed = unwritableOf(deps);
  if (closed !== null) {
    return closed;
  }
  return plan.kind === 'fresh' ? freshSearch(call) : replayFetch(call, plan);
};
