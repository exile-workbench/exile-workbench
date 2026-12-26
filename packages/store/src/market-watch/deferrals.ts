// The market-watch deferrals (S12b R7, X49): one upserted row per listing, its misses and its deferral. This file
// holds the module's only mutable statement, the upsert MUTABLE_TABLES lists for market_watch_deferrals.
import type Database from 'better-sqlite3';
import {
  DummyDriver,
  Kysely,
  SqliteAdapter,
  SqliteIntrospector,
  SqliteQueryCompiler,
  type CompiledQuery,
} from 'kysely';
import { z } from 'zod';
import {
  ListingIdSchema,
  type LeagueId,
  type ListingId,
  type Result,
} from '@exile-workbench/contracts';
import type { StoreLogger } from '../deps.ts';
import type { StoreReadError } from '../errors.ts';
import type { DB } from '../generated/db.generated.ts';
import type { ModuleTables } from '../generated/module-tables.ts';
import type { SqlOp } from '../writer/ops.ts';

/** The market-watch module's tables (S5 R5): every query here compiles only against them. */
type MarketWatchDb = Pick<DB, ModuleTables['market-watch']>;

export type Deferral = {
  readonly misses: number;
  /** Wall ms, 0 = not deferred. */
  readonly deferredUntil: number;
  /** The last miss's class (R6). */
  readonly reason: string;
};

/** A queued op's fixed share of the queue bound beside its text bytes (S5 R20). */
const OP_OVERHEAD_BYTES = 64;

// A compile-only Kysely: no driver ever runs a query, the compiled SQL runs on better-sqlite3 (S5 R6).
export const marketWatchDb = (): Kysely<MarketWatchDb> =>
  new Kysely<MarketWatchDb>({
    dialect: {
      createAdapter: () => new SqliteAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (db) => new SqliteIntrospector(db),
      createQueryCompiler: () => new SqliteQueryCompiler(),
    },
  });

type DeferRow = {
  readonly league: LeagueId;
  readonly listingId: ListingId;
  readonly misses: 'add-one' | 'zero';
  readonly untilMs: number;
  readonly reason: string;
  readonly nowMs: number;
};

const upsertQuery = (row: DeferRow): CompiledQuery =>
  marketWatchDb()
    .insertInto('market_watch_deferrals')
    .values({
      league: row.league,
      listing_id: row.listingId,
      misses: row.misses === 'add-one' ? 1 : 0,
      deferred_until: row.untilMs,
      reason: row.reason,
      updated_at: row.nowMs,
    })
    .onConflict((oc) =>
      oc.columns(['league', 'listing_id']).doUpdateSet((eb) => ({
        misses:
          row.misses === 'add-one'
            ? eb('market_watch_deferrals.misses', '+', 1)
            : eb.ref('excluded.misses'),
        deferred_until: eb.ref('excluded.deferred_until'),
        // A reset keeps the last miss's class: only a miss names one.
        reason:
          row.misses === 'add-one'
            ? eb.ref('excluded.reason')
            : eb.ref('market_watch_deferrals.reason'),
        updated_at: eb.ref('excluded.updated_at'),
      })),
    )
    .compile();

const opOf = (row: DeferRow): SqlOp => {
  const compiled = upsertQuery(row);
  return {
    kind: 'market_watch_deferrals',
    bytes:
      Buffer.byteLength(row.league, 'utf8') +
      Buffer.byteLength(row.listingId, 'utf8') +
      Buffer.byteLength(row.reason, 'utf8') +
      OP_OVERHEAD_BYTES,
    row: { league: row.league, listingId: row.listingId, reason: row.reason },
    run: (db: Database.Database) => {
      db.prepare(compiled.sql).run(...compiled.parameters);
    },
  };
};

/** R7: one more miss. `untilMs` is computed by the caller from the row's misses (pricing's `deferredUntilOf`). */
export const deferOp = (d: {
  readonly league: LeagueId;
  readonly listingId: ListingId;
  readonly untilMs: number;
  readonly reason: string;
  readonly nowMs: number;
}): SqlOp => opOf({ ...d, misses: 'add-one' });

/** R7: a pass that wrote a row clears the listing's misses and its deferral. */
export const resetOp = (r: {
  readonly league: LeagueId;
  readonly listingId: ListingId;
  readonly nowMs: number;
}): SqlOp => opOf({ ...r, misses: 'zero', untilMs: 0, reason: '' });

const SELECT_DEFERRALS = (league: LeagueId): CompiledQuery =>
  marketWatchDb()
    .selectFrom('market_watch_deferrals')
    .select(['listing_id', 'misses', 'deferred_until', 'reason'])
    .where('league', '=', league)
    .orderBy('listing_id')
    .compile();

const DeferralRowSchema = z.object({
  listing_id: ListingIdSchema,
  misses: z.number(),
  deferred_until: z.number(),
  reason: z.string(),
});

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const readError = (detail: string): Result<never, StoreReadError> => ({
  ok: false,
  error: { code: 'store.read', detail },
});

/** Every deferral row of the league keyed by listing id. A negative misses reads as 0 and is logged (failure matrix). */
export const deferralsOf = (
  readDb: Database.Database,
  league: LeagueId,
  logger: StoreLogger,
): Result<ReadonlyMap<ListingId, Deferral>, StoreReadError> => {
  let rows: unknown[];
  try {
    const q = SELECT_DEFERRALS(league);
    rows = readDb.prepare(q.sql).all(...q.parameters);
  } catch (error) {
    return readError(messageOf(error));
  }
  const out = new Map<ListingId, Deferral>();
  for (const found of rows) {
    const parsed = DeferralRowSchema.safeParse(found);
    if (!parsed.success) {
      return readError(`market_watch_deferrals row unreadable: ${parsed.error.message}`);
    }
    const row = parsed.data;
    const sane = Number.isInteger(row.misses) && row.misses >= 0;
    if (!sane) {
      logger.warn(
        { league, listingId: row.listing_id, misses: row.misses },
        'market-watch deferral misses unreadable, read as 0',
      );
    }
    out.set(row.listing_id, {
      misses: sane ? row.misses : 0,
      deferredUntil: row.deferred_until,
      reason: row.reason,
    });
  }
  return { ok: true, value: out };
};
