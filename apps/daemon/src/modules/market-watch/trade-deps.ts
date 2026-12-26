// The market-watch trade adapter: the trade client's facade in the pricing run's shape at priority `background`,
// the job's origin. The pricing run's driver only calls `search` and `fetch`, so this is where the priority reaches
// every acquire. Adapter: the shape of the price module's own (`modules/price/ask.ts`, tradeDeps).
import type { BankStatus, LeagueId } from '@exile-workbench/contracts';
import type { PricingDeps } from '@exile-workbench/pricing';
import type { Trade2Client } from '@exile-workbench/trade';
import type { Peers } from '../../define-module.ts';

/** The bank origin of the PoE2 job's requests, and of a call that names none. */
export const MARKET_WATCH_ORIGIN = 'market-watch-poe2';
/** The PoE1 job's bank origin and the origin of every price_checks row it writes. */
export const MARKET_WATCH_ORIGIN_POE1 = 'market-watch-poe1';
/** The bank's least gate after a GGG 429. */
const MIN_GATE_MS = 1000;

/** A fetch names the search record of its query (`parentId`). */
export const tradeDeps = (
  trade2: Pick<Trade2Client, 'search' | 'fetch'>,
  league: LeagueId,
  origin: string = MARKET_WATCH_ORIGIN,
): Pick<PricingDeps, 'search' | 'fetch'> => {
  const parents = new Map<string, string | null>();
  const call = { priority: 'background', origin, league } as const;
  return {
    search: async (text, signal) => {
      const answer = await trade2.search({ ...call, body: text, signal });
      const queryId = answer.ok ? answer.value.answer.id : undefined;
      if (answer.ok && queryId !== undefined) {
        parents.set(queryId, answer.value.recordId);
      }
      return answer;
    },
    fetch: async (queryId, ids, signal) =>
      trade2.fetch({ ...call, queryId, ids, parentId: parents.get(queryId) ?? null, signal }),
  };
};

/** The bank's gate for the family after a GGG 429, at least 1000 ms (as `modules/price/ask.ts`). */
export const gateMsOf =
  (bankStatus: Peers['bankStatus']): PricingDeps['gateMs'] =>
  (family) =>
    Math.max(MIN_GATE_MS, bankStatus()?.families[family]?.gatedMs ?? MIN_GATE_MS);

/**
 * How many background searches an origin the bank keeps no slot for could send now; no limit is known
 * while there is no bank status, and the bank itself answers then.
 */
export const searchRoomOf =
  (searches: () => BankStatus['backgroundSearches'] | undefined) => (): number => {
    const now = searches();
    return now === undefined ? Infinity : now.max - now.reserved - now.used;
  };
