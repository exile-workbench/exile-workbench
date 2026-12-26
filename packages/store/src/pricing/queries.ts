// price_checks writes and the 48 h cache read (S5 R13, R14, R16): Kysely builds, better-sqlite3 runs synchronously (R6).
import type Database from 'better-sqlite3';
import {
  DummyDriver,
  Kysely,
  SqliteAdapter,
  SqliteIntrospector,
  SqliteQueryCompiler,
  type Insertable,
} from 'kysely';
import { z } from 'zod';
import {
  PriceStatusSchema,
  type ItemHash,
  type LeagueId,
  type PriceStatus,
  type Result,
} from '@exile-workbench/contracts';
import type { StoreReadError } from '../errors.ts';
import type { DB } from '../generated/db.generated.ts';
import type { ModuleTables } from '../generated/module-tables.ts';
import type { SqlOp } from '../writer/ops.ts';

/** The pricing module's tables (S5 R5): every query here compiles only against them, AC12 type-checks with it. */
export type PriceDb = Pick<DB, ModuleTables['price']>;

export type AskRecord = {
  /** `replay` is a cache hit the price module answers (S5), `reprice` a market-watch replay (S12b E-S12b-11). */
  readonly kind: 'run' | 'replay' | 'refused' | 'hung_up' | 'reprice';
  readonly ts: number;
  readonly runId: string | null;
  readonly replayOf: number | null;
  readonly league: LeagueId | null;
  readonly origin: string;
  readonly itemHash: ItemHash;
  readonly itemText: string;
  readonly rung0Hash: string | null;
  readonly category: string | null;
  readonly status: PriceStatus | null;
  /** The canonical PriceRun JSON, stored byte-equal (R13, X19). */
  readonly answer: string | null;
  readonly answerV: number | null;
  readonly refusal: string | null;
  readonly searches: number;
  readonly fetches: number;
  /** S12a R30: the pricing rules version the run used, null on a refused or hung_up row. */
  readonly rulesV: number | null;
  /** S12a R29, R30: the own-accounts key the run used, null on a refused or hung_up row. */
  readonly ownKey: string | null;
};

export type CachedQuery = {
  readonly league: LeagueId;
  readonly rung0Hash: string;
  readonly windowMs: number;
  /** S12a R31: a row hits only under the same rules version and own-accounts key. */
  readonly rulesV: number;
  readonly ownKey: string;
};

export type CachedHit = {
  /** The price_checks row, null for a hit from memory (its row is not committed yet). */
  readonly rowId: number | null;
  readonly ts: number;
  readonly answer: string;
  readonly answerV: number;
  readonly status: PriceStatus;
  readonly fromMemory: boolean;
  /** S21 R7: the origin of the check this hit repeats (the row's column, or the held op's). */
  readonly origin: string;
};

/** Rows past this many ms ahead of now are outside the cache window (R14's future clamp). */
const FUTURE_CLAMP_MS = 60_000;
/** A queued op's fixed share of the queue bound beside its text bytes (R20). */
const OP_OVERHEAD_BYTES = 64;

// A compile-only Kysely: no driver ever runs a query, the compiled SQL runs on better-sqlite3 (R6).
export const priceDb = (): Kysely<PriceDb> =>
  new Kysely<PriceDb>({
    dialect: {
      createAdapter: () => new SqliteAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (db) => new SqliteIntrospector(db),
      createQueryCompiler: () => new SqliteQueryCompiler(),
    },
  });

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const readError = (detail: string): Result<never, StoreReadError> => ({
  ok: false,
  error: { code: 'store.read', detail },
});

const utf8Bytes = (text: string | null): number =>
  text === null ? 0 : Buffer.byteLength(text, 'utf8');

const rowOf = (rec: AskRecord): Insertable<PriceDb['price_checks']> => ({
  ts: rec.ts,
  kind: rec.kind,
  run_id: rec.runId,
  replay_of: rec.replayOf,
  league: rec.league,
  origin: rec.origin,
  item_hash: rec.itemHash,
  item_text: rec.itemText,
  rung0_hash: rec.rung0Hash,
  category: rec.category,
  status: rec.status,
  answer: rec.answer,
  answer_v: rec.answerV,
  refusal: rec.refusal,
  searches: rec.searches,
  fetches: rec.fetches,
  rules_v: rec.rulesV,
  own_key: rec.ownKey,
});

/** One op that inserts one `price_checks` row, never an update (R13). */
export const insertAskOp = (rec: AskRecord): SqlOp => {
  const row = rowOf(rec);
  const textBytes = [
    row.kind,
    row.run_id ?? null,
    row.league ?? null,
    row.origin,
    row.item_hash,
    row.item_text,
    row.rung0_hash ?? null,
    row.category ?? null,
    row.status ?? null,
    row.answer ?? null,
    row.refusal ?? null,
    row.own_key ?? null,
  ].reduce((sum, text) => sum + utf8Bytes(text), 0);
  const compiled = priceDb().insertInto('price_checks').values(row).compile();
  return {
    kind: 'price_checks',
    bytes: textBytes + OP_OVERHEAD_BYTES,
    row,
    run: (db) => {
      db.prepare(compiled.sql).run(...compiled.parameters);
    },
  };
};

/** S12b R4, R12: the columns market-watch reads of a price_checks row it links to, `answer` as stored text. */
export type CheckRow = {
  readonly id: number;
  readonly ts: number;
  readonly kind: string;
  readonly answer: string | null;
  readonly answerV: number | null;
  readonly status: PriceStatus | null;
  readonly itemText: string;
  readonly itemHash: string;
  readonly rung0Hash: string | null;
  readonly category: string | null;
  readonly refusal: string | null;
  readonly rulesV: number | null;
  readonly ownKey: string | null;
};

const CheckRowSchema = z.object({
  id: z.number(),
  ts: z.number(),
  kind: z.string(),
  answer: z.string().nullable(),
  answer_v: z.number().nullable(),
  status: PriceStatusSchema.nullable(),
  item_text: z.string(),
  item_hash: z.string(),
  rung0_hash: z.string().nullable(),
  category: z.string().nullable(),
  refusal: z.string().nullable(),
  rules_v: z.number().nullable(),
  own_key: z.string().nullable(),
});

/** Bound parameters per statement: under SQLite's default limit with room to spare. */
const IDS_PER_READ = 500;

/** The rows of the given ids, an unknown id absent, one `IN` read per 500 ids. */
export const queryChecksByIds = (
  readDb: Database.Database,
  ids: readonly number[],
): Result<readonly CheckRow[], StoreReadError> => {
  const out: CheckRow[] = [];
  for (let at = 0; at < ids.length; at += IDS_PER_READ) {
    const chunk = ids.slice(at, at + IDS_PER_READ);
    const compiled = priceDb()
      .selectFrom('price_checks')
      .select([
        'id',
        'ts',
        'kind',
        'answer',
        'answer_v',
        'status',
        'item_text',
        'item_hash',
        'rung0_hash',
        'category',
        'refusal',
        'rules_v',
        'own_key',
      ])
      .where('id', 'in', chunk)
      .orderBy('id')
      .compile();
    let found: unknown[];
    try {
      found = readDb.prepare(compiled.sql).all(...compiled.parameters);
    } catch (error) {
      return readError(messageOf(error));
    }
    for (const raw of found) {
      const parsed = CheckRowSchema.safeParse(raw);
      if (!parsed.success) {
        return readError(`price_checks row unreadable: ${parsed.error.message}`);
      }
      const r = parsed.data;
      out.push({
        id: r.id,
        ts: r.ts,
        kind: r.kind,
        answer: r.answer,
        answerV: r.answer_v,
        status: r.status,
        itemText: r.item_text,
        itemHash: r.item_hash,
        rung0Hash: r.rung0_hash,
        category: r.category,
        refusal: r.refusal,
        rulesV: r.rules_v,
        ownKey: r.own_key,
      });
    }
  }
  return { ok: true, value: out };
};

const CachedRowSchema = z.object({
  id: z.number(),
  ts: z.number(),
  answer: z.string(),
  answer_v: z.number(),
  status: PriceStatusSchema,
  origin: z.string(),
});

/** The 48 h cache (R14): the newest matching `run` row, or `Err(store.read)` on any read failure, never a miss. */
export const queryCached = (
  readDb: Database.Database,
  q: CachedQuery,
  nowMs: number,
): Result<CachedHit | null, StoreReadError> => {
  const compiled = priceDb()
    .selectFrom('price_checks')
    .select(['id', 'ts', 'answer', 'answer_v', 'status', 'origin'])
    .where('league', '=', q.league)
    .where('rung0_hash', '=', q.rung0Hash)
    .where('kind', '=', 'run')
    .where('rules_v', '=', q.rulesV)
    .where('own_key', '=', q.ownKey)
    .where('status', 'in', ['ok', 'insufficient_data'])
    .where('ts', '>=', nowMs - q.windowMs)
    .where('ts', '<=', nowMs + FUTURE_CLAMP_MS)
    .orderBy('ts', 'desc')
    .orderBy('id', 'desc')
    .limit(1)
    .compile();
  let found: unknown;
  try {
    found = readDb.prepare(compiled.sql).get(...compiled.parameters);
  } catch (error) {
    return readError(messageOf(error));
  }
  if (found === undefined) {
    return { ok: true, value: null };
  }
  // A run row without its answer breaks R13: an error, so the caller buys no search on a broken archive.
  const parsed = CachedRowSchema.safeParse(found);
  if (!parsed.success) {
    return readError(`price_checks row unreadable: ${parsed.error.message}`);
  }
  const { id, ts, answer, answer_v: answerV, status, origin } = parsed.data;
  return {
    ok: true,
    value: { rowId: id, ts, answer, answerV, status, fromMemory: false, origin },
  };
};
