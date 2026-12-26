// S13 R16, R18, R19: the rebuild op. One synchronous transaction: a new generation G = current + 1 started by its
// `rebuild` row, `mod_liquidity` replaced by the seed rows, the seed samples as G's history, then every stored run
// learned into G in id order, as the drain would.
import type Database from 'better-sqlite3';
import { z } from 'zod';
import type { SqlOp } from '../writer/ops.ts';
import {
  consumeInto,
  INSERT_RUN_SQL,
  learnInto,
  UPSERT_ROW_SQL,
  type ConsumeEntry,
  type LearnRun,
  type StoreLearner,
} from './learn-op.ts';
import type { Seed } from './seed-lines.ts';
import { UNCONSUMED_SQL, UnconsumedRunsSchema, type UnconsumedRun } from './unconsumed.ts';
import { currentGen } from './view.ts';

/** The drain's R11 rules, handed in by the daemon so the store never parses a `PriceRun`. */
export type ParseRun = (
  row: UnconsumedRun,
) =>
  | { readonly kind: 'learn'; readonly run: LearnRun }
  | { readonly kind: 'consume'; readonly entry: Omit<ConsumeEntry, 'gen'> };

export type RebuildReport = {
  readonly gen: number;
  readonly seedRows: number;
  readonly seedSamples: number;
  readonly nullRows: number;
  readonly badLines: number;
  readonly runs: {
    readonly learned: number;
    readonly skipped: number;
    readonly unreadable: number;
  };
};

/** Plan decision P7: keyset pages, never an open iterator (better-sqlite3 refuses a write beside one). */
const PAGE = 256;

const INSERT_SEED_SAMPLE_SQL =
  'INSERT INTO "liquidity_samples" ("gen", "ts", "league", "category", "stat_id", "ratio", "total_before", "total_after", "accepted", "source", "check_id", "rebase_of", "learned_at") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, \'export-pg\', NULL, NULL, ?)';
const COUNT_RUNS_SQL = 'SELECT COUNT(*) AS "n" FROM "price_checks" WHERE "kind" = \'run\'';
const CountSchema = z.object({ n: z.number() });

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

type RebuildCtx = {
  readonly seed: Seed;
  readonly learner: StoreLearner;
  readonly nowMs: number;
  readonly parseRun: ParseRun;
};
type RunKind = keyof RebuildReport['runs'];
/** One rebuild in flight: the transaction's connection, its context and the new generation. */
type Rebuild = { readonly db: Database.Database; readonly ctx: RebuildCtx; readonly gen: number };

/** `mod_liquidity` replaced by the seed rows, the seed samples as the new generation's history. */
const seedInto = ({ db, ctx, gen }: Rebuild): void => {
  db.prepare('DELETE FROM "mod_liquidity"').run();
  const upsert = db.prepare(UPSERT_ROW_SQL);
  for (const row of ctx.seed.rows) {
    upsert.run(
      row.league,
      row.category,
      row.statId,
      row.ewma,
      row.samples,
      row.updatedAt ?? ctx.nowMs,
    );
  }
  const sample = db.prepare(INSERT_SEED_SAMPLE_SQL);
  for (const s of ctx.seed.samples) {
    sample.run(
      gen,
      s.ts,
      s.league,
      s.category,
      s.statId,
      s.ratio,
      s.totalBefore,
      s.totalAfter,
      s.accepted,
      ctx.nowMs,
    );
  }
};

/** A run whose learning threw: its savepoint rolled back, then consumed `unreadable` (G1). */
const consumeUnreadable = (
  { db, ctx, gen }: Rebuild,
  row: UnconsumedRun,
  error: unknown,
): RunKind => {
  db.exec('ROLLBACK TO "liquidity_run"');
  db.exec('RELEASE "liquidity_run"');
  consumeInto(
    db,
    { gen, checkId: row.id, kind: 'unreadable', detail: `learn failed: ${messageOf(error)}` },
    ctx.nowMs,
  );
  return 'unreadable';
};

/** One stored run: consumed as the parser says, or learned inside a savepoint that a throw rolls back (G1). */
const drainRun = (rebuild: Rebuild, row: UnconsumedRun): RunKind => {
  const { db, ctx, gen } = rebuild;
  const parsed = ctx.parseRun(row);
  if (parsed.kind === 'consume') {
    consumeInto(db, { ...parsed.entry, gen }, ctx.nowMs);
    return parsed.entry.kind;
  }
  db.exec('SAVEPOINT "liquidity_run"');
  try {
    learnInto(db, { gen, nowMs: ctx.nowMs, learner: ctx.learner }, parsed.run);
    db.exec('RELEASE "liquidity_run"');
    return 'learned';
  } catch (error) {
    return consumeUnreadable(rebuild, row, error);
  }
};

/** One keyset page of stored runs: what each became and the id to continue after, null on the last page. */
const drainPage = (
  rebuild: Rebuild,
  page: Database.Statement,
  afterId: number,
): { readonly kinds: RunKind[]; readonly next: number | null } => {
  const rows = UnconsumedRunsSchema.parse(page.all(afterId, PAGE));
  const kinds = rows.map((row) => drainRun(rebuild, row));
  const last = rows.at(-1);
  return { kinds, next: last === undefined || rows.length < PAGE ? null : last.id };
};

/** Every stored run in id order, learned into the new generation as the drain would. */
const drainRuns = (rebuild: Rebuild): RebuildReport['runs'] => {
  const runs = { learned: 0, skipped: 0, unreadable: 0 };
  const page = rebuild.db.prepare(UNCONSUMED_SQL);
  let afterId: number | null = 0;
  while (afterId !== null) {
    const done = drainPage(rebuild, page, afterId);
    for (const kind of done.kinds) {
      runs[kind] += 1;
    }
    afterId = done.next;
  }
  return runs;
};

const rebuildBody = (db: Database.Database, ctx: RebuildCtx): RebuildReport => {
  const gen = currentGen(db) + 1;
  const runRows = CountSchema.parse(db.prepare(COUNT_RUNS_SQL).get()).n;
  const detail = JSON.stringify({
    seedRows: ctx.seed.rows.length,
    seedSamples: ctx.seed.samples.length,
    runs: runRows,
  });
  db.prepare(INSERT_RUN_SQL).run(gen, null, 'rebuild', 0, 0, ctx.nowMs, detail);
  const rebuild: Rebuild = { db, ctx, gen };
  seedInto(rebuild);
  const runs = drainRuns(rebuild);
  return {
    gen,
    seedRows: ctx.seed.rows.length,
    seedSamples: ctx.seed.samples.length,
    nullRows: ctx.seed.nullRows,
    badLines: ctx.seed.badLines,
    runs,
  };
};

/**
 * The rebuild as one op. Spec gap G1 (owner chose the recommendation): a run whose learning throws is consumed
 * `unreadable` inside the same transaction (its partial writes rolled back to a savepoint), never failing the rebuild.
 * A throw anywhere else (the seed, `parseRun`, a refused statement outside the savepoint) fails the whole op.
 */
export const rebuildOp = (
  ctx: RebuildCtx,
): SqlOp & { readonly report: () => RebuildReport | null; readonly threw: () => boolean } => {
  let report: RebuildReport | null = null;
  let threw = false;
  return {
    kind: 'liquidity.rebuild',
    bytes: 4096,
    row: { seed_rows: ctx.seed.rows.length, seed_samples: ctx.seed.samples.length },
    run: (db) => {
      report = null;
      try {
        report = rebuildBody(db, ctx);
      } catch (error) {
        threw = true;
        throw error;
      }
    },
    report: () => report,
    threw: () => threw,
  };
};
