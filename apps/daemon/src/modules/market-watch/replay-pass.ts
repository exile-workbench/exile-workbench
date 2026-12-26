// The replay pass (S12b R6, R9-R14, R25): the source's stored body resent, the page priced by S4's summary, the vanish
// diff, the verdict, then one price_checks row with its run row, vanish rows and deferral reset in one transaction.
import {
  ItemHashSchema,
  ListingIdSchema,
  PRICE_RUN_VERSION,
  type LeagueId,
  type PriceRun,
  type Result,
} from '@exile-workbench/contracts';
import {
  assembleReplay,
  canonicalModVector,
  rulesVersionOf,
  repriceVerdict,
  sendReplay,
  vanishedOf,
  type RateTable,
  type ReplayDeps,
  type ReplayPage,
  type SourceRow,
} from '@exile-workbench/pricing';
import type { OwnListing, VanishDraft } from '@exile-workbench/store';
import { ownAccountsKey } from './own-key.ts';
import { messageOf, missed, type PassLogger, type PassResult } from './pass.ts';
import type { MarketWatchPorts } from './store-adapter.ts';

/** S12b R12: the origin of every price_checks row of the PoE2 job, and of a pass that names none. */
export const ROW_ORIGIN = 'market-watch';

export type PassDeps = {
  /** S28 R4: the row's origin, absent = ROW_ORIGIN. */
  readonly origin?: string;
  readonly ports: Pick<MarketWatchPorts, 'ownIds' | 'record' | 'passTail'>;
  readonly trade: ReplayDeps;
  readonly league: LeagueId;
  readonly nowMs: () => number;
  /** 32 lower-case hex characters. */
  readonly runId: () => string;
  /** S12b R19: since when the ask has sat at or under the low (under-low.ts), null for no streak. */
  readonly underLowSinceMs: number | null;
  readonly rates: () => RateTable | null;
  /** X58: read per call. */
  readonly ownAccounts: () => readonly string[];
  readonly logger: PassLogger;
};

type Source = { readonly row: SourceRow; readonly run: PriceRun };

type Priced = {
  readonly replay: PriceRun;
  readonly search: ReplayPage['search'];
  readonly ownIds: ReadonlySet<string>;
  readonly accounts: readonly string[];
  readonly nowMs: number;
};

const draftsOf = (source: PriceRun, priced: Priced): VanishDraft[] =>
  vanishedOf({
    source,
    replay: priced.replay,
    search: priced.search,
    ownIds: priced.ownIds,
  }).flatMap((v) => {
    const id = ListingIdSchema.safeParse(v.listingId);
    return id.success ? [{ ...v, listingId: id.data }] : [];
  });

/** The send and the assembly: a miss, or the replay run with what the write needs. */
const priceReplay = async (
  listing: OwnListing,
  run: PriceRun,
  deps: PassDeps,
): Promise<Result<Priced, PassResult>> => {
  if (run.queryBody === null) {
    return { ok: false, error: missed('invalid-run', 'the source holds no queryBody') };
  }
  // One rate table and one own list per pass: the sweep and the summary price the page alike (S4 R48).
  const rates = deps.rates();
  const accounts = deps.ownAccounts();
  const pricing = { game: run.game, nowMs: deps.nowMs(), rates, ownAccounts: accounts };
  const sent = await sendReplay(run.queryBody, pricing, deps.trade);
  if (!sent.ok) {
    return { ok: false, error: missed(sent.error.kind, sent.error.detail) };
  }
  const own = deps.ports.ownIds(deps.league);
  if (!own.ok) {
    return { ok: false, error: missed('store-read', own.error.detail) };
  }
  const nowMs = deps.nowMs();
  const page: ReplayPage = sent.value;
  const assembled = assembleReplay(
    run,
    {
      searchTotal: page.search.total,
      queryId: page.search.id ?? null,
      listings: page.listings,
      fetches: page.fetches,
      sweeps: page.sweeps,
      unchecked: page.unchecked,
    },
    { nowMs, rates, ownAccounts: accounts, runId: deps.runId() },
  );
  if (!assembled.ok) {
    // R11: logged with the listing id, never written.
    deps.logger.warn(
      { listingId: listing.listingId, detail: assembled.error.detail },
      'market-watch replay run invalid',
    );
    return { ok: false, error: missed('invalid-run', assembled.error.detail) };
  }
  return {
    ok: true,
    value: { replay: assembled.value, search: page.search, ownIds: own.value, accounts, nowMs },
  };
};

/** R12, R13, R14: the reprice row, its runs row and vanish rows in one transaction. */
const writeReplay = async (
  pass: { readonly listing: OwnListing; readonly source: Source; readonly priced: Priced },
  deps: PassDeps,
): Promise<PassResult> => {
  const { listing, source, priced } = pass;
  const { row, run } = source;
  const { replay, nowMs } = priced;
  const itemHash = ItemHashSchema.safeParse(row.itemHash);
  if (!itemHash.success) {
    return missed('invalid-run', 'the source row item_hash is unreadable');
  }
  const verdict = repriceVerdict({
    run: replay,
    ask: listing.ask,
    underLowSinceMs: deps.underLowSinceMs,
    nowMs,
  });
  const drafts = draftsOf(run, priced);
  const tail = deps.ports.passTail({
    run: {
      ts: nowMs,
      league: deps.league,
      listingId: listing.listingId,
      kind: 'replay',
      status: replay.status,
      verdict: verdict.action,
    },
    vanish:
      drafts.length === 0
        ? null
        : { drafts, modVector: canonicalModVector(run), priorCheckId: row.id },
  });
  const recorded = await deps.ports.record(
    {
      kind: 'reprice',
      ts: nowMs,
      runId: replay.runId,
      replayOf: row.id,
      league: deps.league,
      origin: deps.origin ?? ROW_ORIGIN,
      itemHash: itemHash.data,
      itemText: row.itemText,
      rung0Hash: row.rung0Hash,
      category: row.category,
      status: replay.status,
      answer: JSON.stringify(replay),
      answerV: PRICE_RUN_VERSION,
      refusal: null,
      searches: replay.spend.searches,
      fetches: replay.spend.fetches,
      rulesV: rulesVersionOf(replay.game),
      ownKey: ownAccountsKey(priced.accounts),
    },
    tail,
  );
  if (!recorded.ok) {
    return { kind: 'refused-write', detail: `${recorded.error.code}: ${recorded.error.detail}` };
  }
  return { kind: 'wrote', pass: 'replay', verdict: verdict.action, vanished: drafts.length };
};

const replayOnce = async (
  listing: OwnListing,
  source: Source,
  deps: PassDeps,
): Promise<PassResult> => {
  const priced = await priceReplay(listing, source.run, deps);
  return priced.ok ? writeReplay({ listing, source, priced: priced.value }, deps) : priced.error;
};

/** R6: every throw inside the pass is a miss of this listing, never the loop's end. */
export const replayPass = async (
  listing: OwnListing,
  source: { readonly row: SourceRow; readonly run: PriceRun },
  deps: PassDeps,
): Promise<PassResult> => {
  try {
    return await replayOnce(listing, source, deps);
  } catch (error) {
    return missed('thrown', messageOf(error));
  }
};
