// S13 R21, R40: the liquidity view of one (league, category) and the drain's progress, read on the handed connection.
import type Database from 'better-sqlite3';
import { z } from 'zod';

/** stat_id -> row, by shape pricing's `LiquidityView`. */
export type StoreLiquidityView = ReadonlyMap<
  string,
  { readonly ewma: number; readonly samples: number }
>;

/** R40: the current generation, its newest consumed check id and its unreadable count. */
export type LiquidityProgress = {
  readonly gen: number;
  readonly lastCheckId: number;
  readonly unreadable: number;
};

const VIEW_SQL =
  'SELECT "stat_id", "drop_ratio_ewma", "samples" FROM "mod_liquidity" WHERE "league" = ? AND "category" = ?';
const GEN_SQL = 'SELECT MAX("gen") AS "gen" FROM "liquidity_runs"';
const LAST_SQL = 'SELECT MAX("check_id") AS "last" FROM "liquidity_runs" WHERE "gen" = ?';
const UNREADABLE_SQL =
  'SELECT COUNT(*) AS "n" FROM "liquidity_runs" WHERE "gen" = ? AND "kind" = \'unreadable\'';

const ViewRowsSchema = z.array(
  z.object({ stat_id: z.string(), drop_ratio_ewma: z.number(), samples: z.number() }),
);
const GenRowSchema = z.object({ gen: z.number().nullable() }).optional();
const LastRowSchema = z.object({ last: z.number().nullable() }).optional();
const CountRowSchema = z.object({ n: z.number() }).optional();

/** R21: a primary-key prefix read; a null category reads nothing (E-S13-6). */
export const readView = (
  db: Database.Database,
  league: string,
  category: string | null,
): StoreLiquidityView => {
  if (category === null) {
    return new Map();
  }
  const rows = ViewRowsSchema.parse(db.prepare(VIEW_SQL).all(league, category));
  return new Map(
    rows.map((row) => [row.stat_id, { ewma: row.drop_ratio_ewma, samples: row.samples }]),
  );
};

/** The current generation is the largest `gen` of `liquidity_runs`, 1 when it is empty. */
export const currentGen = (db: Database.Database): number =>
  GenRowSchema.parse(db.prepare(GEN_SQL).get())?.gen ?? 1;

export const readProgress = (db: Database.Database): LiquidityProgress => {
  const gen = currentGen(db);
  const last = LastRowSchema.parse(db.prepare(LAST_SQL).get(gen));
  const unreadable = CountRowSchema.parse(db.prepare(UNREADABLE_SQL).get(gen));
  return { gen, lastCheckId: last?.last ?? 0, unreadable: unreadable?.n ?? 0 };
};
