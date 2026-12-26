// Request paths (S3 R1, R7): the trade2 paths, each segment encodeURIComponent-encoded, each checked against its canonical form.
import type { Result } from '@exile-workbench/contracts';
import type { Refused, TradeDataName } from './types.ts';
import { invalidInput } from './validate.ts';

/**
 * The paths of R1, verified live 11.10.2026 (probe 34 `r1.json`, `r3.json`, `r5.json`) and the exchange
 * 25.10.2026 (`r9-E2.json`). No `realm` parameter is sent.
 */
const SEARCH = '/api/trade2/search/poe2/';
const FETCH = '/api/trade2/fetch/';
const EXCHANGE = '/api/trade2/exchange/';
const DATA = '/api/trade2/data/';
// S12c R3, R5: the merchant history, verified live 2026-10-17 (`old: TradeEgressClient.cs:384-390`, probe 42): no realm segment.
const HISTORY = '/api/trade2/history/';

/** R1: a fetch asks 1 to 10 ids (verified live 11.10.2026: 11 ids answer 400, probe 34 `r6.json`). */
const MAX_FETCH_IDS = 10;

// S29 R7: the legacy stash endpoint, PoE1 only (`old: TradeEgressClient.cs:505-516`), so no member of `pathsFor`.
const STASH_ITEMS = '/character-window/get-stash-items';

// Any base resolves a path the same way: the GGG host stays in the transport (R24).
const CANONICAL_BASE = 'https://canonical.invalid';

// An encoded slash or backslash, or an empty segment, could reach another endpoint behind a proxy (R7).
const UNSAFE = /\/\/|%2f|%5c/i;

/** R7: the path part must equal `new URL(path, host).pathname`, so `.`/`..` never move the request. */
export const canonical = (pathname: string, query: string): Result<string, Refused> => {
  if (UNSAFE.test(pathname) || new URL(pathname, CANONICAL_BASE).pathname !== pathname) {
    return { ok: false, error: invalidInput('path', 'not in canonical form') };
  }
  return { ok: true, value: pathname + query };
};

/** `POST /api/trade2/search/poe2/{league}`. */
export const searchPath = (league: string): Result<string, Refused> =>
  canonical(SEARCH + encodeURIComponent(league), '');

/** `POST /api/trade2/exchange/{league}`. */
export const exchangePath = (league: string): Result<string, Refused> =>
  canonical(EXCHANGE + encodeURIComponent(league), '');

/** `GET /api/trade2/history/{league}` (S12c R3). */
export const historyPath = (league: string): Result<string, Refused> =>
  canonical(HISTORY + encodeURIComponent(league), '');

/** `GET {prefix}{id1,...,idN}?query={queryId}`, 1 <= N <= 10, ids joined by an unencoded `,` (S22 R1: one rule for both games). */
export const fetchPathUnder =
  (prefix: string) =>
  (ids: readonly string[], queryId: string): Result<string, Refused> => {
    if (ids.length === 0 || ids.length > MAX_FETCH_IDS) {
      return {
        ok: false,
        error: invalidInput('ids', `${String(ids.length)} ids, not 1 to ${String(MAX_FETCH_IDS)}`),
      };
    }
    return canonical(prefix + ids.join(','), `?query=${encodeURIComponent(queryId)}`);
  };

/** `GET /api/trade2/fetch/{id1,...,idN}?query={queryId}`, 1 <= N <= 10, ids joined by an unencoded `,`. */
export const fetchPath = (ids: readonly string[], queryId: string): Result<string, Refused> =>
  fetchPathUnder(FETCH)(ids, queryId);

/** `GET /character-window/get-stash-items` of one tab, each value encoded (the account's `#` as `%23`). */
export const stashItemsPath = (o: {
  readonly account: string;
  readonly league: string;
  readonly tabIndex: number;
  readonly withTabs: boolean;
}): Result<string, Refused> => {
  if (!Number.isSafeInteger(o.tabIndex) || o.tabIndex < 0) {
    return { ok: false, error: invalidInput('tabIndex', 'not an integer of 0 or more') };
  }
  const account = encodeURIComponent(o.account);
  const league = encodeURIComponent(o.league);
  const tabs = o.withTabs ? '&tabs=1' : '';
  return canonical(
    STASH_ITEMS,
    `?accountName=${account}&realm=pc&league=${league}${tabs}&tabIndex=${String(o.tabIndex)}`,
  );
};

// S35 R2 (A1): the character window on the stash call's host (TRADE_HOST, `old: TradeEgressPolicy.cs:91`, `:188-205`),
// the account RAW and percent-encoded (`old: TradeEgressClient.cs:592-597`: the dash form names another account).
const CHARACTER_WINDOW = {
  'character-list': '/character-window/get-characters',
  'character-items': '/character-window/get-items',
  'character-passives': '/character-window/get-passive-skills',
} as const;

/** `GET /character-window/get-characters|get-items|get-passive-skills`, `character` only on the two halves. */
export const characterWindowPath = (o: {
  readonly kind: keyof typeof CHARACTER_WINDOW;
  readonly account: string;
  readonly character: string | null;
}): Result<string, Refused> => {
  const account = `accountName=${encodeURIComponent(o.account)}&realm=pc`;
  const character = o.character === null ? '' : `&character=${encodeURIComponent(o.character)}`;
  return canonical(CHARACTER_WINDOW[o.kind], `?${account}${character}`);
};

/** `GET /api/trade2/data/leagues` (R26). */
export const leaguesPath = (): string => `${DATA}leagues`;

/** S16 R24: `GET /my-account`, the session's own page (an HTML answer). */
export const myAccountPath = (): string => '/my-account';

/** `GET /api/trade2/data/{stats|items}` (R26). */
export const tradeDataPath = (name: TradeDataName): string => DATA + name;
