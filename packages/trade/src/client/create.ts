// The trade client facade per game (S3 R1, R5, R12, R22, R23, R25; S22 R1-R5): validates each call, then hands it to the
// single-request pipeline, the fetch chunk scheduler or the leagues and trade-data memory caches.
import type {
  Game,
  PoeLeaguesAnswer,
  Trade2DataAnswer,
  Trade2LeaguesAnswer,
} from '@exile-workbench/contracts';
import type { BankLog, MonotonicClock, TradeTransport, WallClock } from '../bank/types.ts';
import type { SessionSource } from '../session/types.ts';
import { createMemoCache, leaguesFreshMs, type MemoReadOutcome } from './cache.ts';
import type { TransportChooser } from './choose.ts';
import { classifyPoe1Leagues } from './classify.ts';
import { fetchChunks } from './fetch.ts';
import { pathsFor } from './game-paths.ts';
import { createHistory, type HistoryInput, type HistoryResult } from './history.ts';
import { createOwnShopSearch } from './own-shop.ts';
import { characterWindowPath, leaguesPath, myAccountPath, tradeDataPath } from './paths.ts';
import type { AppendTradeRecord } from './append-timed.ts';
import {
  hooksOf,
  sendAs,
  sendOne,
  type AcquireGrant,
  type ObserveAnswer,
  type SendDeps,
} from './send.ts';
import { createStashTabs, type StashInput, type StashResult } from './stash.ts';
import { createClientState, type ArchiveWritable, type ClientStatus } from './state.ts';
import type {
  CallInput,
  CharacterWindowKind,
  ClientError,
  ClientResult,
  ExchangeInput,
  FetchInput,
  LeaguesInput,
  OwnShopSearchInput,
  Parsed,
  Poe1LeaguesResult,
  SearchInput,
  Trade2DataResult,
  Trade2ExchangeResult,
  Trade2FetchOutcome,
  Trade2LeaguesResult,
  Trade2SearchResult,
  TradeDataInput,
  TradeDataName,
} from './types.ts';
import {
  namesAccount,
  validateAccountName,
  validateExchangeBody,
  validateLeague,
  validateListingIds,
  validateQueryId,
  validateSearchBody,
} from './validate.ts';

/** What the composition root hands the client (ADR-0003: consumer-declared function types). No league: R23. */
export type Trade2ClientDeps = {
  readonly acquire: AcquireGrant;
  readonly observe: ObserveAnswer;
  /** The transport the root built (S2 X14). */
  readonly transport: TradeTransport;
  /** S27 R15: the other transports a chooser may name, and the chooser. Absent = today's one transport. */
  readonly others?: readonly TradeTransport[];
  readonly choose?: TransportChooser;
  readonly session: SessionSource;
  readonly appendRecord: AppendTradeRecord;
  readonly archiveWritable: ArchiveWritable;
  /** `mono` times everything, `wall` stamps the record's `ts` only. */
  readonly clock: { readonly mono: MonotonicClock; readonly wall: WallClock };
  /** A unique record id per sent request. */
  readonly rng: () => string;
  /** `userAgentOf({ version, contact })`, the header the transport sends (R2). */
  readonly userAgent: string;
  readonly log: Pick<BankLog, 'warn'>;
};

export type Trade2Client = {
  search: (input: SearchInput) => Promise<ClientResult<Trade2SearchResult>>;
  /** Each listing's page ref is `null` when that page's append failed (R21), so the arrays stay aligned. */
  fetch: (input: FetchInput) => Promise<ClientResult<Trade2FetchOutcome>>;
  exchange: (input: ExchangeInput) => Promise<ClientResult<Trade2ExchangeResult>>;
  leagues: (input: LeaguesInput) => Promise<ClientResult<Trade2LeaguesResult>>;
  tradeData: (input: TradeDataInput) => Promise<ClientResult<Trade2DataResult>>;
  /** From memory, no I/O (R25). */
  status: () => ClientStatus;
  /** The user saved a new cookie: `status().session` reads `unknown` until the next answer (R25). */
  sessionSaved: () => void;
  /** S12a R4: the own-shop search, the one body this client builds (`status: any`, the account filter). */
  ownShopSearch: (input: OwnShopSearchInput) => Promise<ClientResult<Trade2SearchResult>>;
  /** S12c R3: the merchant history, one send per call, no cache. */
  history: (input: HistoryInput) => Promise<HistoryResult>;
  /** S16 R24: `GET /my-account` as the session's own page text, family `trade-data`, never following a redirect. */
  account: (input: CallInput) => Promise<ClientResult<string>>;
};

const refusedCall = <T>(error: ClientError): ClientResult<T> => ({
  ok: false,
  error,
  archived: null,
});

const createSearch =
  (deps: SendDeps): Trade2Client['search'] =>
  async (input) => {
    const league = validateLeague(input.league);
    if (!league.ok) {
      return refusedCall(league.error);
    }
    const body = validateSearchBody(input.body);
    if (!body.ok) {
      return refusedCall(body.error);
    }
    const path = pathsFor(deps.game ?? 'poe2').search(league.value);
    if (!path.ok) {
      return refusedCall(path.error);
    }
    const sent = await sendOne(deps, {
      kind: 'search',
      priority: input.priority,
      origin: input.origin,
      signal: input.signal,
      ...(input.acquireSignal === undefined ? {} : { acquireSignal: input.acquireSignal }),
      ...hooksOf(input),
      // R5: the body text exactly as given, never re-serialized.
      request: { method: 'POST', path: path.value, body: body.value },
      league: league.value,
      queryId: null,
      parentId: null,
      chunk: null,
      // The body is the caller's: the account filter in it keeps the search home.
      namesOwnAccount: namesAccount(body.value),
    });
    return sent.result.ok
      ? {
          ok: true,
          value: {
            answer: sent.result.value,
            body: body.value,
            archived: sent.archived,
            recordId: sent.recordId,
          },
          archived: sent.archived,
        }
      : { ok: false, error: sent.result.error, archived: sent.archived };
  };

const createExchange =
  (deps: SendDeps): Trade2Client['exchange'] =>
  async (input) => {
    const league = validateLeague(input.league);
    if (!league.ok) {
      return refusedCall(league.error);
    }
    const body = validateExchangeBody(input.body);
    if (!body.ok) {
      return refusedCall(body.error);
    }
    const path = pathsFor(deps.game ?? 'poe2').exchange(league.value);
    if (!path.ok) {
      return refusedCall(path.error);
    }
    const sent = await sendOne(deps, {
      kind: 'exchange',
      priority: input.priority,
      origin: input.origin,
      signal: input.signal,
      // R22: the body text exactly as given, never re-serialized.
      request: { method: 'POST', path: path.value, body: body.value },
      league: league.value,
      queryId: null,
      parentId: null,
      chunk: null,
      namesOwnAccount: false,
    });
    return sent.result.ok
      ? {
          ok: true,
          value: { answer: sent.result.value, archived: sent.archived, recordId: sent.recordId },
          archived: sent.archived,
        }
      : { ok: false, error: sent.result.error, archived: sent.archived };
  };

const createFetch =
  (deps: SendDeps): Trade2Client['fetch'] =>
  async (input) => {
    const league = validateLeague(input.league);
    if (!league.ok) {
      return refusedCall(league.error);
    }
    const queryId = validateQueryId(input.queryId);
    if (!queryId.ok) {
      return refusedCall(queryId.error);
    }
    const ids = validateListingIds(input.ids);
    if (!ids.ok) {
      return refusedCall(ids.error);
    }
    return fetchChunks(deps, {
      priority: input.priority,
      origin: input.origin,
      signal: input.signal,
      ...(input.acquireSignal === undefined ? {} : { acquireSignal: input.acquireSignal }),
      ...(input.onAdmitted === undefined ? {} : { onAdmitted: input.onAdmitted }),
      ...(input.onGranted === undefined ? {} : { onGranted: input.onGranted }),
      league: league.value,
      queryId: queryId.value,
      ids: ids.value,
      parentId: input.parentId,
    });
  };

/** R26: one GET in family `trade-data`, no league, no query id. */
const readData = async <K extends 'leagues' | 'trade-data'>(
  deps: SendDeps,
  target: { readonly kind: K; readonly path: string },
  call: CallInput,
): Promise<MemoReadOutcome<Parsed<K>>> => {
  const sent = await sendOne(deps, {
    kind: target.kind,
    priority: call.priority,
    origin: call.origin,
    signal: call.signal,
    request: { method: 'GET', path: target.path, body: null },
    league: null,
    queryId: null,
    parentId: null,
    chunk: null,
    namesOwnAccount: false,
  });
  return { result: sent.result, archived: sent.archived };
};

/** One client instance's state and send deps: the game rides on every record (S22 R7), absent = poe2. */
const instanceOf = (
  deps: Trade2ClientDeps,
  game?: Game,
): { readonly state: ReturnType<typeof createClientState>; readonly sendDeps: SendDeps } => {
  const state = createClientState({
    clock: deps.clock.mono,
    archiveWritable: deps.archiveWritable,
  });
  const sendDeps: SendDeps = {
    acquire: deps.acquire,
    observe: deps.observe,
    transport: deps.transport,
    ...(deps.others === undefined ? {} : { others: deps.others }),
    ...(deps.choose === undefined ? {} : { choose: deps.choose }),
    session: deps.session,
    appendRecord: deps.appendRecord,
    state,
    clock: deps.clock,
    rng: deps.rng,
    userAgent: deps.userAgent,
    log: deps.log,
    ...(game === undefined ? {} : { game }),
  };
  return { state, sendDeps };
};

/** The client: no default league anywhere (R23), one state and two memory caches per instance. */
export const createTrade2Client = (deps: Trade2ClientDeps): Trade2Client => {
  const { state, sendDeps } = instanceOf(deps);
  const leaguesCache = createMemoCache<'leagues', Trade2LeaguesAnswer>({
    clock: deps.clock.mono,
    read: async (key, call) => readData(sendDeps, { kind: key, path: leaguesPath() }, call),
    freshMs: (answer) => leaguesFreshMs(answer.result.map((league) => league.id)),
  });
  const dataCache = createMemoCache<TradeDataName, Trade2DataAnswer>({
    clock: deps.clock.mono,
    read: async (key, call) =>
      readData(sendDeps, { kind: 'trade-data', path: tradeDataPath(key) }, call),
  });
  return {
    search: createSearch(sendDeps),
    fetch: createFetch(sendDeps),
    exchange: createExchange(sendDeps),
    leagues: async (input) => leaguesCache.get('leagues', input, { reread: input.reread === true }),
    tradeData: async (input) =>
      dataCache.get(input.name, {
        priority: input.priority,
        origin: input.origin,
        signal: input.signal,
      }),
    status: state.status,
    sessionSaved: state.sessionSaved,
    ownShopSearch: createOwnShopSearch(sendDeps),
    history: createHistory(sendDeps),
    account: async (input) => {
      const sent = await sendOne(sendDeps, {
        kind: 'account',
        priority: input.priority,
        origin: input.origin,
        signal: input.signal,
        request: { method: 'GET', path: myAccountPath(), body: null },
        league: null,
        queryId: null,
        parentId: null,
        chunk: null,
        namesOwnAccount: false,
      });
      return sent.result.ok
        ? { ok: true, value: sent.result.value, archived: sent.archived }
        : { ok: false, error: sent.result.error, archived: sent.archived };
    },
  };
};

/**
 * S22, S28 R1: the PoE1 client, the trade2 facade's search, fetch, exchange, own-shop search, history and status
 * over PoE1's paths, and PoE1's leagues list. No trade data or account read (S22 scope.out).
 */
export type Poe1TradeClient = Pick<
  Trade2Client,
  'search' | 'fetch' | 'exchange' | 'ownShopSearch' | 'history' | 'status' | 'sessionSaved'
> & {
  /** R5: one request per 3 600 000 ms (300 000 ms while no challenge league is listed), one shared in-flight read, GGG's order kept. */
  readonly leagues: (input: LeaguesInput) => Promise<ClientResult<Poe1LeaguesResult>>;
  /** S29 R7: the user's stash, the tab list and one tab's items, one send per call. */
  readonly stashTabs: (input: StashInput) => Promise<StashResult>;
  /**
   * S35 R2: the character window (list, items, passives), one send per call, GGG's text verbatim on a 200. Optional in
   * the type only, for the hand-built clients of other modules' tests: the client always sets it.
   */
  readonly characterWindow?: (input: CharacterWindowInput) => Promise<ClientResult<string>>;
};

/** S35 R2: `character` names the character of the two halves, null on the list. */
type CharacterWindowInput = CallInput & {
  readonly kind: CharacterWindowKind;
  readonly account: string;
  readonly character: string | null;
};

/** S35 R2: one `sendOne` per call on the stash call's host and session; the path names the account, so home only. */
const createCharacterWindow =
  (deps: SendDeps): NonNullable<Poe1TradeClient['characterWindow']> =>
  async (input) => {
    const account = validateAccountName(input.account);
    if (!account.ok) {
      return refusedCall(account.error);
    }
    const path = characterWindowPath({
      kind: input.kind,
      account: account.value,
      character: input.character,
    });
    if (!path.ok) {
      return refusedCall(path.error);
    }
    const sent = await sendOne(deps, {
      kind: input.kind,
      priority: input.priority,
      origin: input.origin,
      signal: input.signal,
      request: { method: 'GET', path: path.value, body: null },
      league: null,
      queryId: null,
      parentId: null,
      chunk: null,
      namesOwnAccount: true,
    });
    return { ...sent.result, archived: sent.archived };
  };

type TradeClients = { readonly poe1: Poe1TradeClient; readonly poe2: Trade2Client };

/** The client of a game: PoE2's is today's trade2 client. */
export type TradeClientOf<G extends Game> = TradeClients[G];

/** R1, R5: PoE1's facade over the same pipeline, every record `poe1`, the leagues list parsed by `PoeLeaguesAnswer`. */
const createPoe1Client = (deps: Trade2ClientDeps): Poe1TradeClient => {
  const { state, sendDeps } = instanceOf(deps, 'poe1');
  const leaguesCache = createMemoCache<'leagues', PoeLeaguesAnswer>({
    clock: deps.clock.mono,
    read: async (_key, call) => {
      const sent = await sendAs(
        sendDeps,
        {
          kind: 'leagues',
          priority: call.priority,
          origin: call.origin,
          signal: call.signal,
          request: { method: 'GET', path: pathsFor('poe1').leagues(), body: null },
          league: null,
          queryId: null,
          parentId: null,
          chunk: null,
          namesOwnAccount: false,
        },
        classifyPoe1Leagues,
      );
      return { result: sent.result, archived: sent.archived };
    },
    freshMs: (answer) => leaguesFreshMs(answer.map((league) => league.id)),
  });
  return {
    search: createSearch(sendDeps),
    fetch: createFetch(sendDeps),
    exchange: createExchange(sendDeps),
    leagues: async (input) => leaguesCache.get('leagues', input, { reread: input.reread === true }),
    ownShopSearch: createOwnShopSearch(sendDeps),
    history: createHistory(sendDeps),
    stashTabs: createStashTabs(sendDeps),
    characterWindow: createCharacterWindow(sendDeps),
    status: state.status,
    sessionSaved: state.sessionSaved,
  };
};

/** S22 R1, R9: one client per game over the same deps (one bank, guard, session and transport). */
export const createTradeClient = <G extends Game>(
  deps: Trade2ClientDeps,
  opts: { readonly game: G },
): TradeClientOf<G> => {
  const builders: { readonly [Key in Game]: (d: Trade2ClientDeps) => TradeClients[Key] } = {
    poe1: createPoe1Client,
    poe2: createTrade2Client,
  };
  return builders[opts.game](deps);
};
