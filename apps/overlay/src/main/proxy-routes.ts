// Main's `/proxy/` (S6 R11, R27, X33, X41, X73; S24 R16): the map follows the process's profile. Under poe2 EE2's trade
// calls go to the daemon client, its price host's three reads to ee2-reads (the daemon's stored pass, the host never
// contacted). Under poe1 APT's four trade routes (an allow-list, D-S24-7), its league list and its poe.ninja dense
// overviews go to the daemon client. Every other host is refused. Patch apt/0002 hands APT's requests here.
import type { DaemonClient } from './daemon-client/client.ts';
import { ee2Read } from './ee2-prices/ee2-reads.ts';
import { fromOwnPage, type EwDaemon, type EwRequest } from './ew-routes.ts';
import { currentProfile } from './host-config.ts';
import { configuredLeagueOf, followLeague, type FollowGame } from './league-follow.ts';

const PREFIX = '/proxy/';
const GGG_HOST = 'www.pathofexile.com';
const TRADE2 = 'api/trade2/';
const TRADE = 'api/trade/';
const PRICE_HOST = 'api.exiledexchange2.dev';
const NINJA_HOST = 'poe.ninja';
const LEAGUES_PATH = '/api/leagues';
const DENSE_PATH = '/poe1/api/economy/current/dense/overviews';
const BODY_CAP = 1_048_576;
const JSON_TYPE = 'application/json';
const BASE = 'http://127.0.0.1';
// D-S24-7: the four trade routes S22 serves, matched on the normalised path; `session` and every other path stay out.
const POE1_TRADE = /^\/trade\/(?:(?:search|exchange|fetch)\/[^/]+|data\/leagues)$/u;

/** What main writes back: status, headers and the body as received. */
export type ProxyAnswer = {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string | Uint8Array;
};

type Hops = Pick<DaemonClient, 'trade2' | 'trade' | 'ninjaPoe1Dense'>;
type TradeRoute = 'trade2' | 'trade';
type DaemonReply = Awaited<ReturnType<DaemonClient['trade2']>>;

type ProxyDeps = {
  /** mountEw's `daemon()` (Task 20). */
  readonly daemon: () => Promise<EwDaemon>;
};

/** One renderer request and what answers it. */
type Ask = { readonly req: EwRequest; readonly deps: ProxyDeps };

// GGG's error shape, the one EE2 reads (`pathofexile-trade.ts:1292-1293`): code 1 unavailable, 2 invalid request.
const refusal = (status: number, message: string): ProxyAnswer => ({
  status,
  headers: { 'content-type': JSON_TYPE },
  body: JSON.stringify({ error: { code: status >= 500 ? 1 : 2, message } }),
});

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

// `..` or `%2e%2e` would leave the prefix once the client's URL is normalised, and carry the token to another daemon
// route; the PoE1 routes are matched on that same normalised path.
const ALLOWED: Readonly<Record<TradeRoute, (path: string) => boolean>> = {
  trade2: (path) => path.startsWith('/trade2/'),
  trade: (path) => POE1_TRADE.test(path),
} as const;
// An encoded `/` or `\` inside a segment survives URL normalisation and can become a separator on the daemon's side.
const ENCODED_SEPARATOR = /%(?:2f|5c)/iu;

/** The normalised path (and query) the hop sends below `/<route>/`, or null when the path is refused. */
const allowedRest = (route: TradeRoute, rest: string): string | null => {
  const prefix = `/${route}/`;
  const url = URL.parse(`${prefix}${rest}`, BASE);
  if (url === null || ENCODED_SEPARATOR.test(url.pathname) || !ALLOWED[route](url.pathname)) {
    return null;
  }
  return url.pathname.slice(prefix.length) + url.search;
};

const canUse = <K extends keyof Hops>(client: object, name: K): client is Pick<Hops, K> =>
  name in client && typeof Reflect.get(client, name) === 'function';

/** The running daemon's client with the hop `name`, or the refusal main answers instead. */
const clientWith = async <K extends keyof Hops>(
  deps: ProxyDeps,
  name: K,
): Promise<
  | { readonly ok: true; readonly client: Pick<Hops, K> }
  | { readonly ok: false; readonly answer: ProxyAnswer }
> => {
  const state = await deps.daemon();
  if (state.kind === 'failed') {
    return { ok: false, answer: refusal(502, `daemon unavailable: ${state.reason}`) };
  }
  return canUse(state.client, name)
    ? { ok: true, client: state.client }
    : { ok: false, answer: refusal(503, `daemon client has no ${name} route`) };
};

const answerOf = (reply: DaemonReply): ProxyAnswer => {
  if (reply.kind !== 'answer') {
    return refusal(502, reply.cause);
  }
  const headers: Record<string, string> = {
    'content-type': reply.contentType ?? JSON_TYPE,
    ...reply.rateHeaders,
  };
  if (reply.retryAfter !== null) {
    headers['retry-after'] = reply.retryAfter;
  }
  return { status: reply.status, headers, body: reply.body };
};

const forward = async (
  route: TradeRoute,
  rest: string,
  { req, deps }: Ask,
): Promise<ProxyAnswer> => {
  const path = allowedRest(route, rest);
  if (path === null) {
    return refusal(403, 'path not allowed');
  }
  const method = req.method;
  if (method !== 'GET' && method !== 'POST') {
    return refusal(405, 'method not allowed');
  }
  const body = method === 'POST' ? await readBody(req) : '';
  if (body === null) {
    return refusal(413, 'body too large');
  }
  const use = await clientWith(deps, route);
  if (!use.ok) {
    return use.answer;
  }
  const hop = route === 'trade2' ? use.client.trade2 : use.client.trade;
  return answerOf(await hop(method, path, method === 'POST' ? body : null));
};

const dense = async (league: string, { req, deps }: Ask): Promise<ProxyAnswer> => {
  if (req.method !== 'GET') {
    return refusal(405, 'method not allowed');
  }
  const use = await clientWith(deps, 'ninjaPoe1Dense');
  return use.ok ? answerOf(await use.client.ninjaPoe1Dense(league)) : use.answer;
};

/** S16 R43: a 200 league list answered with only the daemon's configured league (the body unchanged otherwise). */
const followed = async (game: FollowGame, answer: ProxyAnswer, ask: Ask): Promise<ProxyAnswer> => {
  if (answer.status !== 200 || typeof answer.body !== 'string') {
    return answer;
  }
  const state = await ask.deps.daemon();
  if (state.kind !== 'running') {
    return answer;
  }
  const status = await state.client.status();
  const league =
    status.kind === 'answer' && status.status === 200
      ? configuredLeagueOf(status.body, game)
      : null;
  return { ...answer, body: followLeague(answer.body, game, league) };
};

/** S24 R16: APT's trade routes, its league list and poe.ninja's dense overviews; nothing else. */
const poe1Map = async (host: string, rest: string, ask: Ask): Promise<ProxyAnswer> => {
  if (host === GGG_HOST && rest.startsWith(TRADE)) {
    return forward('trade', rest.slice(TRADE.length), ask);
  }
  const url = URL.parse(`/${rest}`, BASE);
  if (host === GGG_HOST && url?.pathname === LEAGUES_PATH) {
    return followed('poe1', await forward('trade', 'data/leagues', ask), ask);
  }
  const league = url?.searchParams.get('league') ?? '';
  if (host === NINJA_HOST && url?.pathname === DENSE_PATH && league !== '') {
    return dense(league, ask);
  }
  return refusal(403, 'host not allowed');
};

const poe2Map = async (host: string, rest: string, ask: Ask): Promise<ProxyAnswer> => {
  if (host === GGG_HOST && rest === `${TRADE2}data/leagues`) {
    return followed('poe2', await forward('trade2', 'data/leagues', ask), ask);
  }
  if (host === GGG_HOST && rest.startsWith(TRADE2)) {
    return forward('trade2', rest.slice(TRADE2.length), ask);
  }
  if (host === PRICE_HOST) {
    return ee2Read(ask.req.method ?? 'GET', rest, ask.deps.daemon);
  }
  return refusal(403, 'host not allowed');
};

/** Answers one `/proxy/<host>/<rest>` request of the renderer (`url` = the request's URL). */
export const routeProxy = async (
  url: string,
  req: EwRequest,
  deps: ProxyDeps,
): Promise<ProxyAnswer> => {
  if (!url.startsWith(PREFIX)) {
    return refusal(404, 'not found');
  }
  if (!fromOwnPage(req)) {
    return refusal(403, 'origin not allowed');
  }
  const target = url.slice(PREFIX.length);
  const slash = target.indexOf('/');
  const host = slash < 0 ? target : target.slice(0, slash);
  const rest = slash < 0 ? '' : target.slice(slash + 1);
  const map = currentProfile() === 'poe1' ? poe1Map : poe2Map;
  return map(host, rest, { req, deps });
};
