// shop-watch reads and the poll write (S12a R15, R17, R20-R22, R26): Kysely builds every statement, better-sqlite3 runs
// it synchronously (ADR-0007). Every value is a bound parameter, every id list one `json_each` over a bound JSON
// array, never one statement per id. This module holds the shop-watch module's only UPDATE statements, on
// my_listings (X49, MUTABLE_TABLES).
import type Database from 'better-sqlite3';
import { z } from 'zod';
import {
  LeagueIdSchema,
  ListingIdSchema,
  type LeagueId,
  type ListingId,
} from '@exile-workbench/contracts';
import type { SqlOp } from '../writer/ops.ts';
import {
  addQuery,
  allOf,
  baselineQuery,
  getOf,
  insertPollQuery,
  listingsQuery,
  newestAsksQuery,
  newestPollQuery,
  newestPollsQuery,
  observedQuery,
  relistedQuery,
  runOf,
  seenQuery,
  stampQuery,
} from './statements.ts';
import type {
  GoneKind,
  JudgeInputs,
  OwnAsk,
  OwnListing,
  RecordedPoll,
  ShopPollRow,
  ShopPollWrite,
} from './types.ts';

/** A queued op's fixed share of the queue bound beside its row bytes (S5 R20). */
const OP_OVERHEAD_BYTES = 64;

/** The judge reads' SQL, each bound with (league, account): the plan tests run them as compiled. */
export const BASELINE_SQL: string = baselineQuery('', '').sql;
export const OBSERVED_SQL: string = observedQuery('', '').sql;
export const NEWEST_POLL_SQL: string = newestPollQuery('', '').sql;
/** The listed rows' SQL, bound with (league, account). */
export const LISTED_SQL: string = listingsQuery({ league: '', account: '', gone: false }).sql;

const PollRowSchema = z.object({
  id: z.number(),
  ts: z.number(),
  league: LeagueIdSchema,
  account: z.string(),
  total: z.number().nullable(),
  searched: z.number(),
  resolved: z.number(),
  seen: z.number(),
  searches: z.number(),
  fetches: z.number(),
  stopped: z.string().nullable(),
  baseline: z.number(),
  delisted: z.number(),
  refusal: z.string().nullable(),
  collapse_total: z.number().nullable(),
  collapse_polls: z.number().nullable(),
  stamped: z.number(),
  added: z.number(),
  stock_hash: z.string(),
  evidence: z.string(),
});

const BaselineRowSchema = z.object({
  id: z.number(),
  ts: z.number(),
  total: z.number().nullable(),
  delisted: z.number(),
});
const ObservedRowSchema = z.object({ total: z.number() });
const CollapseRowSchema = z.object({
  collapse_total: z.number().nullable(),
  collapse_polls: z.number().nullable(),
});

const GoneKindSchema = z.enum(['vanished', 'delisted']);
const ListingRowSchema = z.object({
  league: LeagueIdSchema,
  listing_id: ListingIdSchema,
  account: z.string(),
  first_seen_ms: z.number(),
  last_seen_ms: z.number(),
  gone_at_ms: z.number().nullable(),
  gone_kind: GoneKindSchema.nullable(),
});

const AskRowSchema = z.object({
  listing_id: ListingIdSchema,
  at_ms: z.number(),
  amount: z.number().nullable(),
  currency: z.string().nullable(),
  price_type: z.string().nullable(),
  indexed_at_ms: z.number().nullable(),
  archive_file: z.string(),
  archive_offset: z.number(),
  archive_length: z.number(),
  result_index: z.number(),
});

const RelistedRowSchema = z.object({
  listing_id: ListingIdSchema,
  gone_poll_id: z.number().nullable(),
});

const pollOf = (row: z.infer<typeof PollRowSchema>): ShopPollRow => ({
  id: row.id,
  ts: row.ts,
  league: row.league,
  account: row.account,
  total: row.total,
  searched: row.searched,
  resolved: row.resolved,
  seen: row.seen,
  searches: row.searches,
  fetches: row.fetches,
  stopped: row.stopped,
  baseline: row.baseline === 1,
  delisted: row.delisted === 1,
  refusal: row.refusal,
  collapseTotal: row.collapse_total,
  collapsePolls: row.collapse_polls,
  stamped: row.stamped,
  added: row.added,
  stockHash: row.stock_hash,
  evidence: row.evidence,
});

/** R22: the newest two baselines, the newest observed total outside a counting collapse, the newest poll's count. */
export const readJudgeInputs = (
  db: Database.Database,
  league: LeagueId,
  account: string,
): JudgeInputs => {
  const baselines = z.array(BaselineRowSchema).parse(allOf(db, baselineQuery(league, account)));
  const observed = ObservedRowSchema.optional().parse(getOf(db, observedQuery(league, account)));
  const newest = CollapseRowSchema.optional().parse(getOf(db, newestPollQuery(league, account)));
  const [first, second] = baselines;
  // A re-base (`delisted`) starts a chain: no vanish window reaches across it (R20).
  const prevBaselineTs = first !== undefined && first.delisted === 0 ? (second?.ts ?? null) : null;
  return {
    baseline:
      first === undefined
        ? null
        : {
            pollId: first.id,
            ts: first.ts,
            total: first.total ?? 0,
            delisted: first.delisted === 1,
            prevBaselineTs,
          },
    lastObserved: observed?.total ?? null,
    collapse:
      newest === undefined || newest.collapse_total === null || newest.collapse_polls === null
        ? null
        : { total: newest.collapse_total, polls: newest.collapse_polls },
  };
};

export const readNewestPolls = (
  db: Database.Database,
  q: { readonly league: LeagueId; readonly account: string; readonly n: number },
): readonly ShopPollRow[] =>
  z
    .array(PollRowSchema)
    .parse(allOf(db, newestPollsQuery(q)))
    .map(pollOf);

/** R15: the newest own ask of each id, by one statement. */
export const readNewestAsks = (
  db: Database.Database,
  league: LeagueId,
  ids: readonly ListingId[],
): ReadonlyMap<ListingId, OwnAsk> => {
  const rows = z.array(AskRowSchema).parse(allOf(db, newestAsksQuery(league, JSON.stringify(ids))));
  return new Map(
    rows.map((row) => [
      row.listing_id,
      {
        atMs: row.at_ms,
        amount: row.amount,
        currency: row.currency,
        priceType: row.price_type,
        indexedAtMs: row.indexed_at_ms,
        archive: { file: row.archive_file, offset: row.archive_offset, length: row.archive_length },
        resultIndex: row.result_index,
      },
    ]),
  );
};

/** R26: the account's rows by first sighting, then id, each with its newest ask: one indexed read, one asks read. */
export const readListings = (
  db: Database.Database,
  q: { readonly league: LeagueId; readonly account: string; readonly gone: boolean },
): readonly OwnListing[] => {
  const { league, account, gone } = q;
  const rows = z.array(ListingRowSchema).parse(allOf(db, listingsQuery({ league, account, gone })));
  const asks = readNewestAsks(
    db,
    league,
    rows.map((row) => row.listing_id),
  );
  return rows.map((row) => ({
    league: row.league,
    listingId: row.listing_id,
    account: row.account,
    firstSeenMs: row.first_seen_ms,
    lastSeenMs: row.last_seen_ms,
    goneAtMs: row.gone_at_ms,
    goneKind: row.gone_kind,
    ask: asks.get(row.listing_id) ?? null,
  }));
};

const lastRowId = (db: Database.Database): number | null => {
  const value: unknown = db.prepare('SELECT last_insert_rowid()').pluck().get();
  if (typeof value === 'bigint') {
    return Number(value);
  }
  return typeof value === 'number' ? value : null;
};

const stampIds = (write: ShopPollWrite, kind: GoneKind): readonly ListingId[] =>
  write.stamps.filter((stamp) => stamp.kind === kind).map((stamp) => stamp.listingId);

export type PollOp = SqlOp & {
  /** The poll row's id after the op's last run, null before. */
  readonly pollId: () => number | null;
  readonly relisted: () => RecordedPoll['relisted'];
};

/** R17: the whole poll as one op, so the writer commits it in one transaction. */
export const pollOp = (write: ShopPollWrite): PollOp => {
  const { poll } = write;
  const state: { pollId: number | null; relisted: RecordedPoll['relisted'] } = {
    pollId: null,
    relisted: [],
  };
  const seen = JSON.stringify(write.seenIds);
  return {
    kind: 'shop_polls',
    bytes: Buffer.byteLength(JSON.stringify(write), 'utf8') + OP_OVERHEAD_BYTES,
    row: {
      league: poll.league,
      account: poll.account,
      ts: poll.ts,
      seen: write.seenIds.length,
      stamps: write.stamps.length,
    },
    run: (db) => {
      runOf(db, insertPollQuery(poll));
      const pollId = lastRowId(db);
      state.pollId = pollId;
      state.relisted = z
        .array(RelistedRowSchema)
        .parse(allOf(db, relistedQuery(poll.league, seen)))
        .map((row) => ({ listingId: row.listing_id, goneAtPollId: row.gone_poll_id }));
      runOf(db, seenQuery({ ts: poll.ts, league: poll.league, idsJson: seen }));
      runOf(
        db,
        addQuery({ league: poll.league, account: poll.account, ts: poll.ts, idsJson: seen }),
      );
      for (const kind of ['vanished', 'delisted'] as const) {
        const ids = stampIds(write, kind);
        if (ids.length > 0) {
          runOf(
            db,
            stampQuery({
              ts: poll.ts,
              kind,
              pollId,
              league: poll.league,
              idsJson: JSON.stringify(ids),
            }),
          );
        }
      }
    },
    pollId: () => state.pollId,
    relisted: () => state.relisted,
  };
};
