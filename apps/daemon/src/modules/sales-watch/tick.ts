// The sales-watch tick (S12c R6-R12, R15, S28 R6): the spend gate, the headroom gate, then at most one history call at priority background, then
// one store write of every record and the stamps of fresh own keys, the tick line after the commit.
import type { LeagueId, ListingId } from '@exile-workbench/contracts';
import type { RateTable } from '@exile-workbench/pricing';
import type { OwnListing, SalesWatchStore, ShopWatchPeer, SoldStamp } from '@exile-workbench/store';
import type { HistoryInput, HistoryResult } from '@exile-workbench/trade';
import type { TickOutcome } from '@exile-workbench/workers';
import type { JobLog } from '../../job-log.ts';
import type { HeadroomVerdict } from './headroom.ts';
import { soldOf } from './peer.ts';
import { ledgerRowsOf, tickLine } from './rows.ts';

/** The PoE2 job's name and bank origin (X65), and of a tick that names no origin. */
export const SALES_ORIGIN = 'sales-watch-poe2';
/** S28 R5: the PoE1 job's name and bank origin. */
export const SALES_ORIGIN_POE1 = 'sales-watch-poe1';

export type SalesTickDeps = {
  /** S28 R5: the bank origin of the history call, absent = PoE2's. */
  readonly origin?: string;
  /** S28 R6: asked once, right before the history call; absent = send. */
  readonly headroom?: () => HeadroomVerdict;
  readonly history: () => ((input: HistoryInput) => Promise<HistoryResult>) | undefined;
  readonly store: Pick<SalesWatchStore, 'record' | 'newestStamps'>;
  readonly shopWatch: () => ShopWatchPeer | undefined;
  readonly league: () => LeagueId | null;
  readonly rates: (league: LeagueId) => RateTable | null;
  readonly enabled: () => boolean;
  readonly wallMs: () => number;
  readonly log: JobLog;
};

type Gate =
  | { readonly kind: 'skip'; readonly reason: string }
  | { readonly kind: 'failed' }
  | { readonly kind: 'send'; readonly league: LeagueId; readonly own: readonly OwnListing[] };

// R6: the section, the league, the peer, a complete baseline, then one own listing that is not sold (gone ones count).
const targetOf = (
  deps: SalesTickDeps,
): { readonly reason: string } | { readonly league: LeagueId; readonly shop: ShopWatchPeer } => {
  if (!deps.enabled()) {
    return { reason: 'disabled' };
  }
  const league = deps.league();
  if (league === null) {
    return { reason: 'no-league' };
  }
  const shop = deps.shopWatch();
  if (shop === undefined) {
    return { reason: 'no-shop-watch' };
  }
  return shop.lastBaseline(league) === null ? { reason: 'no-baseline' } : { league, shop };
};

const gateOf = (deps: SalesTickDeps): Gate => {
  const target = targetOf(deps);
  if ('reason' in target) {
    return { kind: 'skip', reason: target.reason };
  }
  const { league, shop } = target;
  const listings = shop.listings(league, { gone: true });
  if (!listings.ok) {
    return { kind: 'failed' };
  }
  const ids: ListingId[] = listings.value.map((l) => l.listingId);
  const stamps = deps.store.newestStamps(league, ids);
  if (!stamps.ok) {
    return { kind: 'failed' };
  }
  const stampOf = new Map<ListingId, SoldStamp>(stamps.value.map((s) => [s.listingId, s]));
  // R15: the gate reads sold through the one rule, so a relisted listing keeps the call.
  const unsold = listings.value.some(
    (l) => soldOf(stampOf.get(l.listingId) ?? null, l.ask) === null,
  );
  return unsold
    ? { kind: 'send', league, own: listings.value }
    : { kind: 'skip', reason: 'all-sold' };
};

const errorOutcome = (
  deps: SalesTickDeps,
  league: LeagueId,
  result: HistoryResult,
): TickOutcome => {
  if (result.ok) {
    return 'changed';
  }
  const error = result.error;
  switch (error.kind) {
    case 'refused':
      // R8: the bank's refusal (background off, budget, no account) yields with no retry inside the tick.
      return 'yielded';
    case 'shape':
      deps.log.warn({
        event: 'sales-watch.unknown-shape',
        line: `sales-watch unknown shape league=${league} detail=${error.detail}`,
      });
      return 'unchanged';
    case 'trade-error':
      if (error.class === 'session') {
        deps.log.warn({
          event: 'sales-watch.session-refused',
          line: `sales-watch session refused status=${String(error.status)}`,
        });
        return 'changed';
      }
      deps.log.warn({
        event: 'sales-watch.trade-error',
        league,
        status: error.status,
        class: error.class,
      });
      return 'changed';
    case 'transport':
      deps.log.warn({ event: 'sales-watch.transport', league, cause: error.cause });
      return 'changed';
  }
};

const recordOf = async (
  deps: SalesTickDeps,
  send: Extract<Gate, { kind: 'send' }>,
  result: Extract<HistoryResult, { ok: true }>,
): Promise<TickOutcome> => {
  const { records, archived } = result.value;
  // D-S12cP-8: a row needs its pointer (R14), so an answer whose append failed writes nothing.
  if (archived === null) {
    deps.log.warn({ event: 'sales-watch.unarchived', league: send.league });
    return 'failed';
  }
  const rows = ledgerRowsOf(records, archived, deps.rates(send.league));
  if (!rows.ok) {
    deps.log.warn({
      event: 'sales-watch.unknown-shape',
      line: `sales-watch unknown shape league=${send.league} detail=${rows.error}`,
    });
    return 'unchanged';
  }
  const now = deps.wallMs();
  const written = await deps.store.record({
    league: send.league,
    firstSeen: now,
    rows: rows.value,
    ownIds: new Set(send.own.map((l) => l.listingId)),
    stampedAt: now,
  });
  if (!written.ok) {
    return 'failed';
  }
  deps.log.info({
    event: 'sales-watch.tick',
    line: tickLine({
      league: send.league,
      fetched: records.length,
      inserted: written.value.inserted,
      stamped: written.value.stamped,
    }),
  });
  return 'changed';
};

/** S28 R6: true when the tick leaves the history window to the other game, one line naming the headroom. */
const heldBack = (deps: SalesTickDeps): boolean => {
  const verdict = deps.headroom?.() ?? { kind: 'send' };
  if (verdict.kind === 'send') {
    return false;
  }
  deps.log.info({
    event: 'sales-watch.headroom',
    line: `sales-watch yielded headroom=${String(verdict.headroom ?? 'unknown')}`,
  });
  return true;
};

/** One tick: the gate, at most one history call (R7), one write (R10, R11). */
export const createSalesTick =
  (deps: SalesTickDeps): ((signal: AbortSignal) => Promise<TickOutcome>) =>
  async (signal) => {
    const gate = gateOf(deps);
    if (gate.kind === 'failed') {
      return 'failed';
    }
    if (gate.kind === 'skip') {
      deps.log.info({
        event: 'sales-watch.skipped',
        line: `sales-watch skipped reason=${gate.reason}`,
      });
      return 'changed';
    }
    const history = deps.history();
    if (history === undefined || heldBack(deps)) {
      return 'yielded';
    }
    const result = await history({
      league: gate.league,
      priority: 'background',
      origin: deps.origin ?? SALES_ORIGIN,
      signal,
    });
    return result.ok ? recordOf(deps, gate, result) : errorOutcome(deps, gate.league, result);
  };
