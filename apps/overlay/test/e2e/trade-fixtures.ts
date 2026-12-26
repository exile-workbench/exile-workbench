// GGG's trade API as the daemon's proxy relays it, for the scenario e2e: the search and fetch answers of 20 distinct
// listings, GGG's rate headers from the live probe on 29.10.2026, each fetch's arrival time kept.
import { createClock } from '../../src/adapters/clock.ts';
import type { FakeHandler, FakeReply } from '../fake-daemon.ts';

export const FETCH_RATE_HEADERS = {
  'x-rate-limit-rules': 'Account,Ip',
  'x-rate-limit-account': '6:4:10',
  'x-rate-limit-account-state': '1:4:0',
  'x-rate-limit-ip': '12:4:60,16:12:60,100:300:300,1000:10800:1800',
  'x-rate-limit-ip-state': '1:4:0,1:12:0,1:300:0,1:10800:0',
  'x-rate-limit-policy': 'trade-fetch-request-limit',
} as const;

export const SEARCH_RATE_HEADERS = {
  'x-rate-limit-rules': 'Account,Ip',
  'x-rate-limit-account': '3:5:60',
  'x-rate-limit-account-state': '1:5:0',
  'x-rate-limit-ip': '8:10:60,15:60:120,60:300:1800,600:10800:3600',
  'x-rate-limit-ip-state': '1:10:0,1:60:0,1:300:0,1:10800:0',
  'x-rate-limit-policy': 'trade-search-request-limit',
} as const;

/** The listings of one search: EE2 fetches its first 20 in two parallel asks of 10 (trade-api.ts). */
export const ROWS = 20;
const SEARCH_ROUTE = 'POST /trade2/search/*';
const FETCH_ROUTE = 'GET /trade2/fetch/*';
const MINUTE_MS = 60_000;

const listingIds = (): readonly string[] =>
  Array.from({ length: ROWS }, (_, i) => `listing-${String(i + 1).padStart(2, '0')}`);

/** One GGG fetch result row: a distinct seller each, so EE2 groups none of the 20. */
const fetchRow = (id: string, n: number, nowMs: number): Record<string, unknown> => ({
  id,
  item: {
    w: 1,
    h: 1,
    icon: '',
    sockets: [],
    name: `Test Loop ${String(n)}`,
    typeLine: 'Amethyst Ring',
    baseType: 'Amethyst Ring',
    rarity: 'Rare',
    frameType: 2,
    ilvl: 80,
    identified: true,
    explicitMods: [],
  },
  listing: {
    indexed: new Date(nowMs - n * MINUTE_MS).toISOString(),
    fee: 1,
    price: { amount: n, currency: 'exalted', type: '~price' },
    account: { name: `seller${String(n)}`, lastCharacterName: `Char${String(n)}` },
  },
});

/** One fetch the fake saw: `at` on the monotonic clock, for the gap between two fetches. */
export type FetchSeen = { readonly at: number; readonly path: string };

/** The trade routes; `rateHeaders: false` answers the same bodies with no rate header, the control. */
export const tradeRoutes = (
  opts: { readonly rateHeaders: boolean },
  fetches: FetchSeen[],
): Record<string, FakeHandler> => {
  const clock = createClock();
  const ids = listingIds();
  const reply = (body: unknown, headers: Readonly<Record<string, string>>): FakeReply => ({
    status: 200,
    body: JSON.stringify(body),
    headers: opts.rateHeaders ? headers : {},
  });
  return {
    [SEARCH_ROUTE]: () =>
      reply({ id: 'q-e2e', result: ids, total: ids.length }, SEARCH_RATE_HEADERS),
    [FETCH_ROUTE]: (request) => {
      fetches.push({ at: clock.monoMs(), path: request.path });
      const now = clock.nowMs();
      const asked = (request.path.split('/trade2/fetch/')[1] ?? '').split('?')[0] ?? '';
      const rows = asked
        .split(',')
        .filter((id) => id !== '')
        .map((id) => fetchRow(id, ids.indexOf(id) + 1, now));
      return reply({ result: rows }, FETCH_RATE_HEADERS);
    },
  };
};
