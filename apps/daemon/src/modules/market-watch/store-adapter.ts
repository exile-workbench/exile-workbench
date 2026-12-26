// The market-watch ports (S12b R1, R12, R22): the shop through ctx.peers.shopWatch, the price rows through the price
// module's store API, the archive through its read, never another module's tables. A narrow deps type, so the tick,
// the passes and the route compile against ports before the wire-up widens ctx.
import {
  ListingIdSchema,
  type LeagueId,
  type ListingId,
  type Result,
} from '@exile-workbench/contracts';
import type { PassLine, QueueReads } from '@exile-workbench/pricing';
import type {
  GameData,
  ListingRefusal,
  Rung0Outcome,
  TradeOptions,
} from '@exile-workbench/game-data';
import type {
  Archive,
  CheckRow,
  CheckTail,
  DeferDraft,
  MarketWatchStore,
  OwnListing,
  Pricing,
  QueueView,
  SalesWatchPeer,
  ShopWatchPeer,
  Sold,
  StoreReadError,
  StoreWriteError,
} from '@exile-workbench/store';

/** R26's game-data entry (S12b Task 14), a port so the passes never wait on it. */
export type BuildListingInput = (req: {
  readonly listing: unknown;
  readonly league: LeagueId;
  readonly trade: TradeOptions;
  /** S19 D18: an incomplete pass is waited for no longer: what it lacks counts as no line. */
  readonly passSettled?: boolean;
}) => Result<Rung0Outcome, ListingRefusal>;

/**
 * E-S12b-6: game data's buildListingInput, null when game data did not load (the cold start yields no-input). `passLine` is
 * the PoE2 side's: a listing with a line in the league's poe.ninja pass is an exchange item (S19 D18), one the pass cannot
 * speak for yet is waited for as one until `passSettled`.
 */
export const buildListingInputOf = (
  gameData: Result<GameData, string>,
  passLine?: (league: LeagueId) => (name: string) => PassLine,
): BuildListingInput | null => {
  if (!gameData.ok) {
    return null;
  }
  const build = gameData.value.buildListingInput;
  if (passLine === undefined) {
    return build;
  }
  return ({ passSettled, ...req }) => {
    const waited: PassLine = passSettled === true ? 'none' : 'downloading';
    const heldBy = passLine(req.league);
    const lineOf = (name: string): PassLine => {
      const line = heldBy(name);
      return line === 'incomplete' ? waited : line;
    };
    return build({ ...req, passLine: lineOf });
  };
};

export type MarketWatchCtx = {
  readonly shopWatch: Pick<ShopWatchPeer, 'account' | 'listings'>;
  readonly marketWatch: MarketWatchStore;
  readonly pricing: Pick<Pricing, 'checksByIds' | 'recordMarketWatchRun'>;
  readonly archive: Pick<Archive, 'read'>;
  /** Null when game data did not load: the cold start yields no-input. */
  readonly buildListingInput: BuildListingInput | null;
  /** S12c R17: read at each use, absent = no sales-watch module. */
  readonly salesWatch: () => Pick<SalesWatchPeer, 'soldMap'> | undefined;
};

export type MarketWatchPorts = {
  /** R1: the listed own listings in the peer's (first_seen_ms, listing_id) order. */
  readonly listings: (league: LeagueId) => Result<readonly OwnListing[], StoreReadError>;
  /** R15: every own listing id, gone or not. */
  readonly ownIds: (league: LeagueId) => Result<ReadonlySet<string>, StoreReadError>;
  readonly queueView: MarketWatchStore['queueView'];
  /** R4: the listing's linked price_checks rows, newest first as its runs. */
  /** R21: the rows of the listings' newest runs. */
  readonly checksByIds: Pricing['checksByIds'];
  readonly sourceRows: (
    view: QueueView,
    id: ListingId,
  ) => Result<readonly CheckRow[], StoreReadError>;
  readonly archiveRead: Archive['read'];
  readonly record: (
    rec: Parameters<Pricing['recordMarketWatchRun']>[0],
    tail: CheckTail,
  ) => ReturnType<Pricing['recordMarketWatchRun']>;
  readonly passTail: MarketWatchStore['passTail'];
  readonly defer: (d: DeferDraft) => Promise<Result<void, StoreWriteError>>;
  readonly buildListingInput: BuildListingInput | null;
  /** S12c R15, R17: every sold listing by the one sold rule, an absent salesWatch peer an empty map. */
  readonly soldMap: (league: LeagueId) => Result<ReadonlyMap<ListingId, Sold>, StoreReadError>;
};

export const marketWatchPorts = (ctx: MarketWatchCtx): MarketWatchPorts => ({
  listings: (league) => ctx.shopWatch.listings(league, { gone: false }),
  ownIds: (league) => {
    const all = ctx.shopWatch.listings(league, { gone: true });
    return all.ok ? { ok: true, value: new Set(all.value.map((l) => l.listingId)) } : all;
  },
  queueView: (league) => ctx.marketWatch.queueView(league),
  checksByIds: (ids) => ctx.pricing.checksByIds(ids),
  sourceRows: (view, id) => {
    const runs = view.runs(id);
    const rows = ctx.pricing.checksByIds(runs.map((r) => r.checkId));
    if (!rows.ok) {
      return rows;
    }
    const byId = new Map(rows.value.map((row) => [row.id, row]));
    return { ok: true, value: runs.flatMap((r) => byId.get(r.checkId) ?? []) };
  },
  archiveRead: async (ref) => ctx.archive.read(ref),
  record: async (rec, tail) => ctx.pricing.recordMarketWatchRun(rec, tail),
  passTail: (p) => ctx.marketWatch.passTail(p),
  defer: async (d) => ctx.marketWatch.defer(d),
  buildListingInput: ctx.buildListingInput,
  soldMap: (league) => ctx.salesWatch()?.soldMap(league) ?? { ok: true, value: new Map() },
});

/** The store's queue view in the shape pricing's queueOf reads (R2, R3, R7); `newestRun` as `currentRunOf` answers it. */
export const queueReadsOf = (
  view: QueueView,
  newestRun: QueueView['newestRun'] = view.newestRun,
): QueueReads => {
  const id = (raw: string): ListingId => ListingIdSchema.parse(raw);
  return {
    lastAskedAt: (raw) => newestRun(id(raw))?.ts ?? 0,
    newestRunTs: (raw) => newestRun(id(raw))?.ts ?? null,
    deferredUntil: (raw) => view.deferral(id(raw))?.deferredUntil ?? 0,
  };
};
