// The daemon client (S6 R26, R27, X33, X34, S17 R26, S16 R8): the only main code that reaches the daemon, on 127.0.0.1, the token only in X-APT-Token.
import { TRADE2_CLICK_CALL_BOUND_MS, type GamePresenceReport } from '@exile-workbench/contracts';
import { Agent, fetch as undiciFetch } from 'undici';
import type { PluginHop } from '../ew-plugin-routes.ts';
import { createTokenCache, type ReadText, type TokenCache } from './token-cache.ts';

const HOST = '127.0.0.1';
const TOKEN_HEADER = 'x-apt-token';
const HOP_TIMEOUT_MS = 10_000;
/** EE2's trade hop outlasts the daemon's longest click call, so the bank's wait never cuts it here (in-game 01.11 D4). */
const TRADE_HOP_TIMEOUT_MS = TRADE2_CLICK_CALL_BOUND_MS + 5000;
/** S20 R32: a waystone is some ten measurements of about 1.6 s, behind an engine's start and what it already runs. */
const MEASURE_HOP_TIMEOUT_MS = 120_000;

/** The daemon's answer passed through (a 401 after the one re-read included), or why no answer came. */
type DaemonAnswer<Body = string> =
  | {
      readonly kind: 'answer';
      readonly status: number;
      readonly body: Body;
      readonly contentType: string | null;
      readonly retryAfter: string | null;
      /** The daemon's `x-rate-limit-*` headers (GGG's, through the trade-proxy), names lower-cased. */
      readonly rateHeaders: Readonly<Record<string, string>>;
    }
  | { readonly kind: 'unreachable'; readonly cause: string }
  | { readonly kind: 'no-token'; readonly cause: string }
  /** S6 R23a: the asking renderer hung up, so the hop was aborted on purpose: no outage. */
  | { readonly kind: 'hung-up'; readonly cause: string };

/** Who asked for a price: the door (`x-ew-caller`), the renderer's hang-up, the ask id (`x-ew-ask`). */
export type PriceFrom = {
  readonly caller?: 'panel' | 'quick' | null;
  readonly gone?: AbortSignal;
  /** S21 R9: the renderer's ask id, already checked by `AskIdSchema`. */
  readonly ask?: string | null;
};

/** The two stored reads of the user's listings: the priced rows, and the items' names. */
export type MyMarketPart = 'rows' | 'items';

export type DaemonClient = {
  /**
   * `POST /price`, the body byte for byte; no timeout (the run has none, S4 R46). `caller` (the door that asked) goes as
   * `x-ew-caller`, the row's origin (in-game 01.11 D7).
   */
  readonly price: (body: string, from?: PriceFrom) => Promise<DaemonAnswer>;
  /** `GET /status`, the open route: no token sent. */
  readonly status: () => Promise<DaemonAnswer>;
  /** `<method> /trade2/<rest>`, `rest` carrying its query; method, query and body unchanged (R11). */
  readonly trade2: (
    method: 'GET' | 'POST',
    rest: string,
    body: string | null,
  ) => Promise<DaemonAnswer>;
  /** `<method> /trade/<rest>`: PoE1's four trade routes (S24 R17), unchanged as trade2 and bounded like it. */
  readonly trade: (
    method: 'GET' | 'POST',
    rest: string,
    body: string | null,
  ) => Promise<DaemonAnswer>;
  /** `GET /ninja/poe1/dense?league=` (S23 R30, S24 R17): the stored PoE1 pass's overviews, 10000 ms. */
  readonly ninjaPoe1Dense: (league: string) => Promise<DaemonAnswer>;
  /** `POST /game/presence` (S1 R21). */
  readonly presence: (report: GamePresenceReport) => Promise<DaemonAnswer>;
  /** `POST /shutdown` (X43). */
  readonly shutdown: () => Promise<DaemonAnswer>;
  /** `POST /restart` (S7 R8a): the daemon stops and exits 75, the supervisor starts it again (S16 R29a, R30). */
  readonly restart: () => Promise<DaemonAnswer>;
  /** `GET /ninja/ee2/<path>` (S17 R26): EE2's namespace map and price overview from the stored poe.ninja pass. */
  readonly ninjaEe2: (path: 'namespace-map' | `overview?league=${string}`) => Promise<DaemonAnswer>;
  /** `GET /settings` (S16 R8). */
  readonly settings: () => Promise<DaemonAnswer>;
  /** `PUT /settings/<section>`, the body the JSON of `body` (S16 R8). */
  readonly putSettings: (section: string, body: unknown) => Promise<DaemonAnswer>;
  /** `GET /trade2/data/leagues`: GGG's league list through the daemon (S16 R8). */
  readonly leagues: () => Promise<DaemonAnswer>;
  /** `GET /trade2/account`: the session's account (S16 R24). */
  readonly account: () => Promise<DaemonAnswer>;
  /** `GET /my-market` or its items' names, PoE2's (S20 R30): the daemon's stored rows, no trade request. */
  readonly myMarket: (part: MyMarketPart, league: string) => Promise<DaemonAnswer>;
  /** `POST /leagues/<action>`, the body the panel's JSON as sent (S16 R38, R39, R42). */
  readonly league: (action: 'switch' | 'dismiss', body: string) => Promise<DaemonAnswer>;
  /** `POST /trade/session` (S3 R27): the login window's cookie value, sent once and never logged (S16 R54). */
  readonly saveSession: (poesessid: string) => Promise<DaemonAnswer>;
  /**
   * S48 R14: `<method> /v1/plugin-panels?...` or `/v1/plugins/<name>/...` with the token, the answer as bytes (a panel's
   * file may be binary); any other path is refused unsent.
   */
  readonly plugin: PluginHop;
  /** `POST /vision/read` (S39 R21), the body the press's request; `gone` ends the read and its program. */
  readonly readScreen: (body: string, gone: AbortSignal) => Promise<DaemonAnswer>;
  /** `POST /pob/waystone` (S20 R32, S40 R29), the page's body as sent; `gone` ends the measurement. */
  readonly waystone: (body: string, gone: AbortSignal) => Promise<DaemonAnswer>;
  /** `GET /pob/waystone/dangers` (S6 R53, S40 R30): what is measured by now. */
  readonly waystoneDangers: () => Promise<DaemonAnswer>;
  /** S21 R16: the one token cache, shared with main's bus subscription (a 401 and a 4401 clear the same copy). */
  readonly tokens: TokenCache;
  /** S21 R16: `ws://127.0.0.1:<port>/bus`, main's bus subscription. */
  readonly busUrl: string;
  /** `http://127.0.0.1:<port>/hub/`: the one URL the launcher hands `shell.openExternal` (S16 R14, R15). */
  readonly hubUrl: string;
  /** `http://127.0.0.1:<port>/hub/launcher.html`: the Configure window's page (S16 R13). */
  readonly configureUrl: string;
};

/** What the client reads of an answer: the DOM's and undici's `Response` both meet it. */
type DaemonResponse = {
  readonly status: number;
  readonly text: () => Promise<string>;
  /** The body as bytes; a fake without it answers its text's UTF-8. */
  readonly arrayBuffer?: () => Promise<ArrayBuffer>;
  readonly headers: {
    readonly get: (name: string) => string | null;
    readonly forEach: (callback: (value: string, name: string) => void) => void;
  };
};

/** What the client sends: a subset of both `RequestInit`s. */
type DaemonRequest = {
  method: string;
  headers: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
};

/** The network ports: the call and the per-hop deadline. */
export type DaemonClientDeps = {
  readonly fetch: (url: string, init: DaemonRequest) => Promise<DaemonResponse>;
  readonly timeout: (ms: number) => AbortSignal;
};

type Hop = {
  readonly method: 'GET' | 'POST' | 'PUT';
  readonly path: string;
  readonly body: string | null;
  readonly auth: 'token' | 'open';
  readonly deadline: 'none' | 'hop' | 'trade' | 'measure';
  readonly headers?: Readonly<Record<string, string>>;
  /** The asking renderer's hang-up (S6 R23a): aborting it closes the hop, which the daemon reads as `gone`. */
  readonly gone?: AbortSignal;
};

const MY_MARKET_PATH = {
  rows: '/my-market',
  items: '/hub/data/my-market/items',
} as const satisfies Record<MyMarketPart, string>;

const DEADLINE_MS = {
  hop: HOP_TIMEOUT_MS,
  trade: TRADE_HOP_TIMEOUT_MS,
  measure: MEASURE_HOP_TIMEOUT_MS,
} as const;

type Wire = {
  readonly base: string;
  readonly deps: DaemonClientDeps;
  readonly log: (line: string) => void;
};

// Undici's default 300 s headers and body timeouts would cut a /price run queued behind trade slots; each hop's
// own signal (deadline, renderer hang-up) is its only end. One pool per client, never per request. The fetch is the
// Agent's own undici: Electron's built-in fetch bundles another undici version than the npm Agent.
const realDeps = (): DaemonClientDeps => {
  const dispatcher = new Agent({ headersTimeout: 0, bodyTimeout: 0 });
  return {
    fetch: async (url, init) => undiciFetch(url, { ...init, dispatcher }),
    timeout: (ms) => AbortSignal.timeout(ms),
  };
};

const causeOf = (e: unknown): string => {
  const message = e instanceof Error ? e.message : String(e);
  const inner = e instanceof Error && e.cause instanceof Error ? `: ${e.cause.message}` : '';
  return `${message}${inner}`;
};

const unreachable = (wire: Wire, hop: Hop, e: unknown): { kind: 'unreachable'; cause: string } => {
  const cause = causeOf(e);
  wire.log(`daemon-client: ${hop.method} ${hop.path} unreachable: ${cause}`);
  return { kind: 'unreachable', cause };
};

const noToken = (wire: Wire, hop: Hop, cause: string): { kind: 'no-token'; cause: string } => {
  wire.log(`daemon-client: ${hop.method} ${hop.path} not sent: ${cause}`);
  return { kind: 'no-token', cause };
};

const requestOf = (wire: Wire, hop: Hop, token: string | null): DaemonRequest => {
  const headers: Record<string, string> = { ...hop.headers };
  if (token !== null) {
    headers[TOKEN_HEADER] = token;
  }
  const init: DaemonRequest = { method: hop.method, headers };
  if (hop.body !== null) {
    headers['content-type'] = 'application/json';
    init.body = hop.body;
  }
  const signals = [
    ...(hop.deadline === 'none' ? [] : [wire.deps.timeout(DEADLINE_MS[hop.deadline])]),
    ...(hop.gone === undefined ? [] : [hop.gone]),
  ];
  const [only] = signals;
  if (only !== undefined) {
    init.signal = signals.length === 1 ? only : AbortSignal.any(signals);
  }
  return init;
};

// EE2's limiter learns GGG's policy from these (renderer common.ts adjustRateLimits): only they pass, never a cookie.
const rateHeadersOf = (headers: DaemonResponse['headers']): Record<string, string> => {
  const kept: Record<string, string> = {};
  headers.forEach((value, name) => {
    if (name.startsWith('x-rate-limit-')) {
      kept[name] = value;
    }
  });
  return kept;
};

/** How an answer's body is read: its text, or (a plugin's file, S48 R14) its bytes. */
type ReadBody<Body> = (response: DaemonResponse) => Promise<Body>;

const readText: ReadBody<string> = async (response) => response.text();

const exchange = async <Body>(
  wire: Wire,
  hop: Hop,
  { token, read }: { readonly token: string | null; readonly read: ReadBody<Body> },
): Promise<DaemonAnswer<Body>> => {
  try {
    const response = await wire.deps.fetch(`${wire.base}${hop.path}`, requestOf(wire, hop, token));
    const body = await read(response);
    return {
      kind: 'answer',
      status: response.status,
      body,
      contentType: response.headers.get('content-type'),
      retryAfter: response.headers.get('retry-after'),
      rateHeaders: rateHeadersOf(response.headers),
    };
  } catch (e) {
    if (hop.gone?.aborted === true) {
      wire.log(`daemon-client: ${hop.method} ${hop.path} hung up by the renderer`);
      return { kind: 'hung-up', cause: 'the renderer hung up' };
    }
    return unreachable(wire, hop, e);
  }
};

// R26: a 401 clears the cache and the file is re-read once; a second 401 is the refusal the caller shows.
const sendRead = async <Body>(
  wire: Wire,
  hop: Hop,
  { tokens, read }: { readonly tokens: TokenCache; readonly read: ReadBody<Body> },
): Promise<DaemonAnswer<Body>> => {
  if (hop.auth === 'open') {
    return exchange(wire, hop, { token: null, read });
  }
  const first = tokens.get();
  if (!first.ok) {
    return noToken(wire, hop, first.error);
  }
  const answer = await exchange(wire, hop, { token: first.value, read });
  if (answer.kind !== 'answer' || answer.status !== 401) {
    return answer;
  }
  tokens.clear();
  wire.log(`daemon-client: ${hop.method} ${hop.path} answered 401, token file re-read once`);
  const second = tokens.get();
  return second.ok
    ? exchange(wire, hop, { token: second.value, read })
    : noToken(wire, hop, second.error);
};

const send = async (wire: Wire, tokens: TokenCache, hop: Hop): Promise<DaemonAnswer> =>
  sendRead(wire, hop, { tokens, read: readText });

// S48 R14: the plugin routes only, and R40's list of them; main built the path after its LOCAL_ID and segment checks.
const PLUGIN_PATH = /^\/v1\/(plugin-panels\?|plugins\/|plugins$)/u;

const bytesOf = async (response: DaemonResponse): Promise<Uint8Array> =>
  response.arrayBuffer === undefined
    ? new TextEncoder().encode(await response.text())
    : new Uint8Array(await response.arrayBuffer());

// One plugin hop: the token like every other hop's (R26's one re-read on a 401), the body read as bytes.
const pluginHop =
  (wire: Wire, tokens: TokenCache): PluginHop =>
  async ({ method, path, body, gone }) => {
    if (!PLUGIN_PATH.test(path)) {
      return { kind: 'unreachable', cause: 'not a plugin path' };
    }
    const hop: Hop = { method, path, body, auth: 'token', deadline: 'hop', gone };
    const answer = await sendRead(wire, hop, { tokens, read: bytesOf });
    return answer.kind === 'answer'
      ? {
          kind: 'answer',
          status: answer.status,
          bytes: answer.body,
          contentType: answer.contentType,
        }
      : answer;
  };
const get = (path: string): Hop => ({
  method: 'GET',
  path,
  body: null,
  auth: 'token',
  deadline: 'hop',
});

const post = (path: string, body: string | null): Hop => ({
  method: 'POST',
  path,
  body,
  auth: 'token',
  deadline: 'hop',
});

// The trade hops (trade2, PoE1's trade) outlast the daemon's longest click call (TRADE_HOP_TIMEOUT_MS).
const tradeHop = (method: 'GET' | 'POST', path: string, body: string | null): Hop => ({
  method,
  path,
  body,
  auth: 'token',
  deadline: 'trade',
});

const measureHop = (body: string, gone: AbortSignal): Hop => ({
  ...post('/pob/waystone', body),
  deadline: 'measure',
  gone,
});

const waystoneCalls = (
  wire: Wire,
  tokens: TokenCache,
): Pick<DaemonClient, 'waystone' | 'waystoneDangers'> => ({
  waystone: async (body, gone) => send(wire, tokens, measureHop(body, gone)),
  waystoneDangers: async () => send(wire, tokens, get('/pob/waystone/dangers')),
});

/** The client of the daemon at `127.0.0.1:<port>` whose token file `<dataDir>\daemon-token` is read through `readText` (X42). */
export const createDaemonClient = (
  options: {
    readonly dataDir: string;
    readonly port: number;
    readonly log: (line: string) => void;
    readonly readText: ReadText;
  },
  deps: DaemonClientDeps = realDeps(),
): DaemonClient => {
  const base = `http://${HOST}:${String(options.port)}`;
  const wire: Wire = { base, deps, log: options.log };
  const tokens = createTokenCache({ dataDir: options.dataDir, readText: options.readText });
  return {
    price: async (body, { caller = null, gone, ask = null } = {}) =>
      send(wire, tokens, {
        ...post('/price', body),
        deadline: 'none',
        ...(gone === undefined ? {} : { gone }),
        headers: {
          ...(caller === null ? {} : { 'x-ew-caller': caller }),
          ...(ask === null ? {} : { 'x-ew-ask': ask }),
        },
      }),
    status: async () => send(wire, tokens, { ...get('/status'), auth: 'open' }),
    trade2: async (method, rest, body) =>
      send(wire, tokens, tradeHop(method, `/trade2/${rest}`, body)),
    trade: async (method, rest, body) =>
      send(wire, tokens, tradeHop(method, `/trade/${rest}`, body)),
    ninjaPoe1Dense: async (league) =>
      send(wire, tokens, get(`/ninja/poe1/dense?league=${encodeURIComponent(league)}`)),
    presence: async (report) => send(wire, tokens, post('/game/presence', JSON.stringify(report))),
    shutdown: async () => send(wire, tokens, post('/shutdown', null)),
    restart: async () => send(wire, tokens, post('/restart', null)),
    ninjaEe2: async (path) => send(wire, tokens, get(`/ninja/ee2/${path}`)),
    settings: async () => send(wire, tokens, get('/settings')),
    putSettings: async (section, body) =>
      send(wire, tokens, {
        ...post(`/settings/${encodeURIComponent(section)}`, JSON.stringify(body)),
        method: 'PUT',
      }),
    leagues: async () => send(wire, tokens, get('/trade2/data/leagues')),
    account: async () => send(wire, tokens, get('/trade2/account')),
    saveSession: async (poesessid) =>
      send(wire, tokens, post('/trade/session', JSON.stringify({ poesessid }))),
    myMarket: async (part, league) =>
      send(
        wire,
        tokens,
        get(`${MY_MARKET_PATH[part]}?game=poe2&league=${encodeURIComponent(league)}`),
      ),
    league: async (action, body) => send(wire, tokens, post(`/leagues/${action}`, body)),
    readScreen: async (body, gone) => send(wire, tokens, { ...post('/vision/read', body), gone }),
    ...waystoneCalls(wire, tokens),
    plugin: pluginHop(wire, tokens),
    tokens,
    busUrl: `ws://${HOST}:${String(options.port)}/bus`,
    hubUrl: `${base}/hub/`,
    configureUrl: `${base}/hub/launcher.html`,
  };
};
