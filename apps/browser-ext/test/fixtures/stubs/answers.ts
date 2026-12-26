// provenance: hand-written route table of the e2e harness's stub server (S32 R18), 09.12.2026; the pacing headers are read at run time from the recorded tapes named in PROVENANCE.md (packages/contracts/fixtures/trade, trade2, bank/observe-429.json). Exports STUB_PAGES, tradeAnswer, rateLimitedAnswer, tradeRoutes.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJsonText } from '@exile-workbench/contracts';
import { RESET, type TlsAnswer, type TlsRoute } from '../../harness/tls-server.ts';

export type Game = 'poe1' | 'poe2';
type Family = 'search' | 'fetch';

/** The path of each game's stub trade page on the mapped host. */
export const STUB_PAGES = {
  poe1: '/trade/search/Standard',
  poe2: '/trade2/search/poe2/Standard',
} as const;

const TAPES = {
  poe1: {
    search: 'packages/contracts/fixtures/trade/poe1-search.json',
    fetch: 'packages/contracts/fixtures/trade/poe1-fetch.json',
  },
  poe2: {
    search: 'packages/contracts/fixtures/trade2/r3.json',
    fetch: 'packages/contracts/fixtures/trade2/r5.json',
  },
} as const;
const RATE_LIMITED = 'packages/contracts/fixtures/bank/observe-429.json';

const PAGES = {
  poe1: 'apps/browser-ext/test/fixtures/stubs/trade-poe1.html',
  poe2: 'apps/browser-ext/test/fixtures/stubs/trade-poe2.html',
} as const;

const API = {
  poe1: { search: /^\/api\/trade\/search\//u, fetch: /^\/api\/trade\/fetch\//u },
  poe2: { search: /^\/api\/trade2\/search\/poe2\//u, fetch: /^\/api\/trade2\/fetch\//u },
} as const;

const BODIES = {
  search: '{"id":"stubquery","complexity":1,"result":["stub1","stub2"],"total":2}',
  fetch: '{"result":[]}',
} as const;

const asRecord = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value)) : {};

const readJson = (path: string): Readonly<Record<string, unknown>> => {
  const parsed = parseJsonText(readFixture(path));
  if (!parsed.ok) {
    throw new Error(`${path} is no JSON`);
  }
  return asRecord(parsed.value);
};

// Only the headers the tap keeps (S32 R11): x-rate-limit-* and retry-after.
const pacingOf = (headers: unknown): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(asRecord(headers)).filter(
      (entry): entry is [string, string] =>
        typeof entry[1] === 'string' &&
        (entry[0].startsWith('x-rate-limit') || entry[0] === 'retry-after'),
    ),
  );

const json = (status: number, headers: Readonly<Record<string, string>>, body: string) => ({
  status,
  headers: { 'content-type': 'application/json', ...headers },
  body,
});

/** The answer of a game's search or fetch, with the recorded tape's pacing headers. */
export const tradeAnswer = (game: Game, family: Family): TlsAnswer =>
  json(200, pacingOf(readJson(TAPES[game][family])['headers']), BODIES[family]);

/** The recorded 429 (S2's observe-429 case): its retry-after and x-rate-limit headers. */
export const rateLimitedAnswer = (): TlsAnswer =>
  json(429, pacingOf(asRecord(readJson(RATE_LIMITED)['request'])['headers']), '{}');

type RouteOptions = { readonly limitedSearch?: Game; readonly resetSearch?: Game };

// A game's search: the recorded answer, the recorded 429, or a reset connection with no HTTP answer.
const searchAnswer = (game: Game, options: RouteOptions): TlsAnswer => {
  if (options.resetSearch === game) {
    return RESET;
  }
  return options.limitedSearch === game ? rateLimitedAnswer() : tradeAnswer(game, 'search');
};

const gameRoutes = (game: Game, options: RouteOptions): readonly TlsRoute[] => [
  {
    method: 'GET',
    path: STUB_PAGES[game],
    answer: {
      status: 200,
      headers: { 'content-type': 'text/html' },
      body: readFixture(PAGES[game]),
    },
  },
  {
    method: 'POST',
    path: API[game].search,
    answer: searchAnswer(game, options),
  },
  { method: 'GET', path: API[game].fetch, answer: tradeAnswer(game, 'fetch') },
];

/** Both stub pages and their search and fetch answers; `limitedSearch` makes that game's search the recorded 429, `resetSearch` a reset with no answer. */
export const tradeRoutes = (options: RouteOptions = {}): readonly TlsRoute[] => [
  ...gameRoutes('poe1', options),
  ...gameRoutes('poe2', options),
];
