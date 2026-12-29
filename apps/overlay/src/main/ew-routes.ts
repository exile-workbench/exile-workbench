// The renderer's way to the daemon: main's own `/ew/price` -> daemon `POST /price`, `/ew/status` -> `GET /status`, `/ew/bank/identities` -> its `GET`, `/ew/my-market*` -> the stored listings (`ew-my-market-routes.ts`), `/ew/waystone` -> `POST /pob/waystone`, `/ew/waystone/dangers` -> its `GET`, `/ew/plugins/*` -> a plugin's routes (`ew-plugin-routes.ts`), through the daemon client, which alone holds the token.
import {
  AskIdSchema,
  LeagueChoiceSchema,
  parseJson,
  PriceRequestSchema,
  type DaemonDown,
} from '@exile-workbench/contracts';
import { z } from 'zod';
import { itemName } from '../item-name/item-name.ts';
import type { DaemonClient, MyMarketPart } from './daemon-client/client.ts';
import { myMarketLeagueOf, myMarketPartOf } from './ew-my-market-routes.ts';
import { isPluginPath, pluginAnswer, type PluginHop } from './ew-plugin-routes.ts';

const PREFIX = '/ew/';
const BODY_CAP = 1_048_576;
const JSON_TYPE = 'application/json';

/** APT's request, the part the routes read (node:http's IncomingMessage meets it). */
export type EwRequest = AsyncIterable<unknown> & {
  readonly url?: string | undefined;
  readonly method?: string | undefined;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly socket: { readonly localPort?: number | undefined };
  readonly setEncoding: (encoding: 'utf8') => unknown;
};

/** APT's response, the part the routes write (node:http's ServerResponse meets it). */
export type EwResponse = {
  readonly writeHead: (status: number, headers: Readonly<Record<string, string>>) => unknown;
  /** `latin1` = a body of bytes, one char per byte (a plugin's file). */
  readonly end: (body: string, encoding?: 'latin1') => unknown;
  /** 'close' before the answer is written = the renderer aborted its ask. */
  readonly on: (event: 'close', listener: () => void) => unknown;
  readonly writableFinished: boolean;
};

type EwListener = (req: EwRequest, res: EwResponse) => void;

/** APT's http server, the part the routes use (node:http's Server meets it). */
export type EwServer = {
  readonly listeners: (event: 'request') => readonly unknown[];
  readonly removeAllListeners: (event: 'request') => unknown;
  readonly on: (event: 'request', listener: EwListener) => unknown;
};

type AnyListener = (...args: never[]) => unknown;

const isListener = (value: unknown): value is AnyListener => typeof value === 'function';

// `league` and `myMarket` are optional so a client without the hop answers a refusal here; `readScreen` is main's own hop.
// `plugin` is optional too: a client without the plugin hop answers the plugin routes 503.
type EwClient = Pick<DaemonClient, 'price' | 'status'> &
  Partial<
    Pick<
      DaemonClient,
      'bankIdentities' | 'league' | 'myMarket' | 'readScreen' | 'waystone' | 'waystoneDangers'
    >
  > & {
    readonly plugin?: PluginHop;
  };

/** What the routes are handed: the daemon, the log and the browser opener. */
type EwDeps = {
  readonly daemon: () => Promise<EwDaemon>;
  readonly log: (line: string) => void;
  /** Electron's `shell.openExternal`; absent = a plugin's open answers 503. */
  readonly openExternal?: (url: string) => Promise<void>;
};

/** The daemon the routes reach: running with its client, or why it could not start (the reason, shown by the panel). */
export type EwDaemon =
  | { readonly kind: 'running'; readonly client: EwClient }
  | {
      readonly kind: 'failed';
      readonly reason: string;
      /** The cause behind `reason` (exit code, the log's last line), for a copyable second line. */
      readonly detail?: string;
      /** The supervisor's state, sent typed beside `error` so the panel never reads the sentence. */
      readonly daemon?: DaemonDown;
      /** A price ask is the user's retry; answers the state the retry started. */
      readonly retry?: () => EwDaemon;
    };

type Reply = {
  readonly status: number;
  readonly body: string;
  readonly contentType: string | null;
  readonly retryAfter: string | null;
  /** The body is bytes as latin1 (a plugin's file). */
  readonly binary?: boolean;
};

type Route = {
  readonly method: 'GET' | 'POST';
  readonly call: (
    body: string,
    client: EwClient,
    /** The door that asked, and the renderer's hang-up. */
    from: {
      readonly caller: Caller | null;
      readonly gone: AbortSignal;
      readonly ask: string | null;
      /** The path and query as the renderer sent them. */
      readonly url: string;
    },
  ) => ReturnType<DaemonClient['price']>;
};

const routeOf = (path: string): Route | null => {
  const part = myMarketPartOf(path);
  if (part !== null) {
    return {
      method: 'GET',
      call: async (_body, client, { url }) => myMarketHop(part, url, client),
    };
  }
  switch (path) {
    case '/ew/price':
      return {
        method: 'POST',
        call: async (body, client, from) => client.price(body, from),
      };
    case '/ew/status':
      return { method: 'GET', call: async (_body, client) => client.status() };
    case '/ew/bank/identities':
      return {
        method: 'GET',
        call: async (_body, client) =>
          client.bankIdentities?.() ?? {
            kind: 'unreachable',
            cause: 'the daemon client has no bank identities route',
          },
      };
    case '/ew/league':
      return { method: 'POST', call: async (body, client) => leagueHop(body, client) };
    case '/ew/waystone':
      return {
        method: 'POST',
        call: async (body, client, { gone }) =>
          client.waystone?.(body, gone) ?? {
            kind: 'unreachable',
            cause: 'the daemon client has no waystone route',
          },
      };
    case '/ew/waystone/dangers':
      return {
        method: 'GET',
        call: async (_body, client) =>
          client.waystoneDangers?.() ?? {
            kind: 'unreachable',
            cause: 'the daemon client has no waystone route',
          },
      };
    default:
      return null;
  }
};

// The panel's league action, parsed here; the daemon judges the league itself.
// The choice is the contracts' LeagueChoiceSchema (strict, 1..64); only the action is this route's.
const LeagueActionSchema = z.looseObject({ action: z.enum(['switch', 'dismiss']) });

const badRequest = (error: string): Awaited<ReturnType<DaemonClient['price']>> => ({
  kind: 'answer',
  status: 400,
  body: JSON.stringify({ ok: false, error }),
  contentType: JSON_TYPE,
  retryAfter: null,
  rateHeaders: {},
});

const myMarketHop = async (
  part: MyMarketPart,
  url: string,
  client: EwClient,
): ReturnType<DaemonClient['price']> => {
  const league = myMarketLeagueOf(url);
  if (league === null) {
    return badRequest('not a My Market read');
  }
  return client.myMarket === undefined
    ? { kind: 'unreachable', cause: 'the daemon client has no My Market route' }
    : client.myMarket(part, league);
};

const leagueHop = async (body: string, client: EwClient): ReturnType<DaemonClient['price']> => {
  const parsed = parseJson(body, LeagueActionSchema, 'LeagueAction');
  const { action, ...rest } = parsed.ok ? parsed.value : { action: null };
  const choice = LeagueChoiceSchema.safeParse(rest);
  if (action === null || !choice.success) {
    return badRequest('not a league action');
  }
  return client.league === undefined
    ? { kind: 'unreachable', cause: 'the daemon client has no league route' }
    : client.league(action, JSON.stringify(choice.data));
};

const refusal = (status: number, error: string): Reply => ({
  status,
  body: JSON.stringify({ ok: false, error }),
  contentType: JSON_TYPE,
  retryAfter: null,
});

// Main's 502 for a daemon that is not running: with the typed state the user's sentence and its detail apart,
// without it (an older supervisor answer) the old `daemon unavailable: <reason>`.
const daemonDown = (state: Extract<EwDaemon, { kind: 'failed' }>): Reply => ({
  status: 502,
  body: JSON.stringify(
    state.daemon === undefined
      ? { ok: false, error: `daemon unavailable: ${state.reason}` }
      : { ok: false, error: state.reason, detail: state.detail ?? null, daemon: state.daemon },
  ),
  contentType: JSON_TYPE,
  retryAfter: null,
});
const pathOf = (req: EwRequest): string => (req.url ?? '').split('?')[0] ?? '';

// A browser marks every request it sends: a page elsewhere sends `cross-site` or `same-site` even when it sends no Origin (a no-cors GET).
const ownFetchSite = (site: string | string[] | undefined): boolean =>
  site === undefined || site === 'same-origin' || site === 'none';

/** Main's own origin only (`/ew/` and APT's `/proxy/`): a page elsewhere, or a rebound host name, is refused. */
export const fromOwnPage = (req: EwRequest): boolean => {
  const port = String(req.socket.localPort);
  const own = [`127.0.0.1:${port}`, `localhost:${port}`];
  const { host, origin } = req.headers;
  return (
    typeof host === 'string' &&
    own.includes(host) &&
    (origin === undefined || own.some((name) => origin === `http://${name}`)) &&
    ownFetchSite(req.headers['sec-fetch-site'])
  );
};

const readBody = async (req: EwRequest): Promise<string | null> => {
  req.setEncoding('utf8');
  let text = '';
  for await (const chunk of req) {
    text += String(chunk);
    if (text.length > BODY_CAP) {
      return null;
    }
  }
  return text;
};

const CALLERS = ['panel', 'quick'] as const;

type Caller = (typeof CALLERS)[number];

const isCaller = (value: unknown): value is Caller => CALLERS.some((caller) => caller === value);

/** The door that asked, only a known one: the daemon stores it as the row's origin. */
const callerOf = (req: EwRequest): Caller | null => {
  const caller = req.headers['x-ew-caller'];
  return isCaller(caller) ? caller : null;
};

/**
 * The renderer's ask id, only one value that passes `AskIdSchema` (a repeated header arrives joined, so it
 * fails); any other value is dropped and the ask gets no progress frame.
 */
const askOf = (req: EwRequest): string | null => {
  const ask = req.headers['x-ew-ask'];
  return typeof ask === 'string' && AskIdSchema.safeParse(ask).success ? ask : null;
};

/** An item text's class and name (`Helmets | Superior Sandsworn Tiara`), never its mods: the log's view of an item. */
export const itemHead = (text: string): string => {
  const itemClass = text
    .split(/\r?\n/u)
    .find((line) => line.startsWith('Item Class: '))
    ?.slice('Item Class: '.length);
  return `${itemClass ?? '?'} | ${itemName(text) ?? '?'}`;
};

// A body that is no PriceRequest logs as an empty item ("? | ?"); the daemon refuses it on its own.
const itemTextOf = (body: string): string => {
  const parsed = parseJson(body, PriceRequestSchema, 'PriceRequest');
  return parsed.ok ? parsed.value.itemText : '';
};

// Which door asked and for which item, at arrival, to tell a stale or doubled ask from the user's press.
const priceAskLine = (req: EwRequest, body: string): string =>
  `ew: price ask caller=${callerOf(req) ?? '?'} item=${itemHead(itemTextOf(body))}`;

// A plugin's route, from main's own page only; the daemon's state answers as for any route.
const pluginRouteAnswer = async (
  req: EwRequest,
  deps: EwDeps,
  gone: AbortSignal,
): Promise<Reply | typeof HUNG_UP> => {
  if (!fromOwnPage(req)) {
    return refusal(403, 'origin not allowed');
  }
  const body = req.method === 'POST' ? await readBody(req) : '';
  if (body === null) {
    return refusal(413, 'body too large');
  }
  const state = await deps.daemon();
  if (state.kind === 'failed') {
    return daemonDown(state);
  }
  const reply = await pluginAnswer({
    method: req.method ?? 'GET',
    url: req.url ?? '',
    body,
    gone,
    hop: state.client.plugin,
    openExternal: deps.openExternal,
  });
  return reply === null ? HUNG_UP : { ...reply, retryAfter: null };
};

const answer = async (
  req: EwRequest,
  deps: EwDeps,
  gone: AbortSignal,
): Promise<Reply | typeof HUNG_UP> => {
  const { daemon, log } = deps;
  if (isPluginPath(pathOf(req))) {
    return pluginRouteAnswer(req, deps, gone);
  }
  const route = routeOf(pathOf(req));
  if (route === null) {
    return refusal(404, 'not found');
  }
  if (!fromOwnPage(req)) {
    return refusal(403, 'origin not allowed');
  }
  if (req.method !== route.method) {
    return refusal(405, 'method not allowed');
  }
  const body = route.method === 'POST' ? await readBody(req) : '';
  if (body === null) {
    return refusal(413, 'body too large');
  }
  if (pathOf(req) === '/ew/price') {
    log(priceAskLine(req, body));
  }
  const found = await daemon();
  // Only the user's price ask starts a failed daemon again; a status read (the panel's wait) only reports it.
  const state =
    found.kind === 'failed' && pathOf(req) === '/ew/price' ? (found.retry?.() ?? found) : found;
  if (state.kind === 'failed') {
    return daemonDown(state);
  }
  const reply = await route.call(body, state.client, {
    caller: callerOf(req),
    gone,
    ask: askOf(req),
    url: req.url ?? '',
  });
  if (reply.kind === 'hung-up') {
    return HUNG_UP;
  }
  return reply.kind === 'answer' ? reply : refusal(502, reply.cause);
};

/** The renderer left, so its closed response gets nothing and main logs no status. */
const HUNG_UP = null;

const send = (res: EwResponse, reply: Reply): void => {
  const headers: Record<string, string> = { 'content-type': reply.contentType ?? JSON_TYPE };
  if (reply.retryAfter !== null) {
    headers['retry-after'] = reply.retryAfter;
  }
  res.writeHead(reply.status, headers);
  if (reply.binary === true) {
    res.end(reply.body, 'latin1');
  } else {
    res.end(reply.body);
  }
};

// The renderer's abort closes main's response unfinished; the daemon hop hangs up with it.
const goneOf = (res: EwResponse): AbortSignal => {
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableFinished) {
      controller.abort();
    }
  });
  return controller.signal;
};

const isEw = (req: EwRequest): boolean => req.url?.startsWith(PREFIX) ?? false;

/**
 * Read again and again while shown: the Rate limiting popup's status and lines (ee2/0009) and a build's dangers while they are
 * measured (ee2/0016). An answered read is no log line, a refused or failed one still is.
 */
const REPEATED = ['/ew/status', '/ew/bank/identities', '/ew/waystone/dangers'] as const;

const quietWhenOk = (req: EwRequest, status: number): boolean =>
  status === 200 && req.method === 'GET' && REPEATED.some((path) => path === pathOf(req));

/**
 * Serves `/ew/*` on APT's server. The request listeners already on it (APT's static files, which would
 * open `/ew/price` as a file) are re-registered behind a filter that skips `/ew/`.
 */
export const attachEwRoutes = (
  server: EwServer,
  deps: EwDeps,
): { readonly asking: () => boolean; readonly answered: () => number } => {
  // The /ew/price asks between arrival and answer, so the auto-switch never cuts one off; the answered count
  // lets it hold off while the panel showing an answer may still be open.
  const flights = { price: 0, answered: 0 };
  const earlier = server.listeners('request').filter(isListener);
  server.removeAllListeners('request');
  for (const listener of earlier) {
    server.on('request', (req, res) => {
      if (!isEw(req)) {
        Reflect.apply(listener, server, [req, res]);
      }
    });
  }
  server.on('request', (req, res) => {
    if (!isEw(req)) {
      return;
    }
    const line = `ew: ${req.method ?? 'GET'} ${pathOf(req)}`;
    const priced = pathOf(req) === '/ew/price';
    flights.price += priced ? 1 : 0;
    answer(req, deps, goneOf(res))
      .finally(() => {
        flights.price -= priced ? 1 : 0;
        flights.answered += priced ? 1 : 0;
      })
      .then(
        (reply) => {
          if (reply === HUNG_UP) {
            return;
          }
          if (!quietWhenOk(req, reply.status)) {
            deps.log(`${line} -> ${String(reply.status)}`);
          }
          send(res, reply);
        },
        (e: unknown) => {
          deps.log(`${line} failed: ${e instanceof Error ? e.message : String(e)}`);
          send(res, refusal(500, 'overlay main failed'));
        },
      );
  });
  return { asking: () => flights.price > 0, answered: () => flights.answered };
};
