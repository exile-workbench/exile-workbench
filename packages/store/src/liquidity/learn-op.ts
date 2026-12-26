// S13 R2-R10, R18, R41: the learn op. One run's rungs in tape order inside one transaction: per rung the key's
// bounded accepted window, its trailing rejected run and its row, the injected learner's step, then the writes.
// Raw prepared SQL (depcruise admits Kysely only in the query folders). The store never imports pricing (R3): the
// learner is handed in by shape.
import type Database from 'better-sqlite3';
import { z } from 'zod';
import type { SqlOp } from '../writer/ops.ts';

/** A key's row, declared by shape (pricing's `LiquidityRow`). */
type LearnRow = { readonly ewma: number; readonly samples: number };

/** The learner's answer for one rung, declared by shape (pricing's `LearnStep`). */
export type LearnStep =
  | { readonly kind: 'skip'; readonly why: 'zero-zero' | 'no-key' }
  | { readonly kind: 'accept'; readonly ratio: number; readonly row: LearnRow }
  | {
      readonly kind: 'reject';
      readonly ratio: number;
      readonly median: number;
      readonly run: number;
    }
  | {
      readonly kind: 'rebase';
      readonly ratio: number;
      readonly row: LearnRow;
      readonly run: number;
    };

/** The rung members the learner reads (S1's `PriceRung` by shape). */
export type LearnRungRow = {
  readonly droppedId: string;
  readonly droppedKey?: string;
  readonly totalBefore: number;
  readonly totalAfter: number;
};

/** The pure learner the daemon hands the store (pricing's `rungKeyOf` and `learnRung`). */
export type StoreLearner = {
  readonly keyOf: (rung: LearnRungRow) => string | null;
  readonly learn: (
    input: {
      readonly history: readonly number[];
      readonly trailing: readonly number[];
      readonly row: LearnRow | null;
    },
    rung: LearnRungRow,
  ) => LearnStep;
};

/** One stored run to learn: its `price_checks` row id, time, league, category (`''` for none) and rungs. */
export type LearnRun = {
  readonly checkId: number;
  readonly ts: number;
  readonly league: string;
  readonly category: string;
  readonly rungs: readonly LearnRungRow[];
};

type OutlierEvent = {
  readonly key: string;
  readonly ratio: number;
  readonly median: number;
  readonly run: number;
};
type RebaseEvent = {
  readonly key: string;
  readonly run: number;
  readonly from: number | null;
  readonly to: number;
};

/** What one learned run wrote, with R40's log events. */
export type LearnReport = {
  readonly kind: 'learned';
  readonly rungs: number;
  readonly samples: number;
  readonly noKey: number;
  readonly outliers: readonly OutlierEvent[];
  readonly rebases: readonly RebaseEvent[];
};

/** A run consumed without learning (R11, R15a): its `liquidity_runs` row only. */
export type ConsumeEntry = {
  readonly gen: number;
  readonly checkId: number;
  readonly kind: 'skipped' | 'unreadable';
  readonly detail: string | null;
};

const KEY_WHERE = '"gen" = ? AND "league" = ? AND "category" = ? AND "stat_id" = ?';

/** E-S13-11: the key's newest 200 accepted ratios, an index range on the samples index. */
export const WINDOW_SQL: string = `SELECT "ratio" FROM "liquidity_samples" WHERE ${KEY_WHERE} AND "accepted" = 1 ORDER BY "id" DESC LIMIT 200`;
/** R8: a run before this sample holds at most 2 rejected rows (the third re-bases). */
export const TRAILING_SQL: string = `SELECT "id", "ts", "ratio", "total_before", "total_after", "check_id" FROM "liquidity_samples" WHERE ${KEY_WHERE} AND "accepted" = 0 ORDER BY "id" DESC LIMIT 2`;
/** The newest accepted id: the trailing run is the rejected rows newer than it. */
export const NEWEST_ACCEPTED_SQL: string = `SELECT "id" FROM "liquidity_samples" WHERE ${KEY_WHERE} AND "accepted" = 1 ORDER BY "id" DESC LIMIT 1`;
export const ROW_SQL =
  'SELECT "drop_ratio_ewma", "samples" FROM "mod_liquidity" WHERE "league" = ? AND "category" = ? AND "stat_id" = ?';
const INSERT_SAMPLE_SQL =
  'INSERT INTO "liquidity_samples" ("gen", "ts", "league", "category", "stat_id", "ratio", "total_before", "total_after", "accepted", "source", "check_id", "rebase_of", "learned_at") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';
/** The value form of the meta upsert S9's guard admits for a listed table. */
export const UPSERT_ROW_SQL =
  'INSERT INTO "mod_liquidity" ("league", "category", "stat_id", "drop_ratio_ewma", "samples", "updated_at") VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT ("league", "category", "stat_id") DO UPDATE SET "drop_ratio_ewma" = "excluded"."drop_ratio_ewma", "samples" = "excluded"."samples", "updated_at" = "excluded"."updated_at"';
export const INSERT_RUN_SQL =
  'INSERT INTO "liquidity_runs" ("gen", "check_id", "kind", "rungs", "samples", "at", "detail") VALUES (?, ?, ?, ?, ?, ?, ?)';

const TrailingRowsSchema = z.array(
  z
    .object({
      id: z.number(),
      ts: z.number(),
      ratio: z.number(),
      total_before: z.number().nullable(),
      total_after: z.number().nullable(),
      check_id: z.number().nullable(),
    })
    .transform((row) => ({
      id: row.id,
      ts: row.ts,
      ratio: row.ratio,
      totalBefore: row.total_before,
      totalAfter: row.total_after,
      checkId: row.check_id,
    })),
);
const WindowRowsSchema = z.array(z.object({ ratio: z.number() }));
const NewestAcceptedSchema = z.object({ id: z.number() }).optional();
const StoredRowSchema = z.object({ drop_ratio_ewma: z.number(), samples: z.number() }).optional();

type TrailingRow = z.output<typeof TrailingRowsSchema>[number];

/** The per-op statements, prepared once on the handed connection. */
const statementsOf = (db: Database.Database) => ({
  window: db.prepare(WINDOW_SQL),
  trailing: db.prepare(TRAILING_SQL),
  newestAccepted: db.prepare(NEWEST_ACCEPTED_SQL),
  row: db.prepare(ROW_SQL),
  insertSample: db.prepare(INSERT_SAMPLE_SQL),
  upsertRow: db.prepare(UPSERT_ROW_SQL),
  insertRun: db.prepare(INSERT_RUN_SQL),
});

type Statements = ReturnType<typeof statementsOf>;
type KeyArgs = readonly [number, string, string, string];
type LearnCtx = {
  readonly gen: number;
  readonly nowMs: number;
  readonly learner: StoreLearner;
};
/** What one rung's work reads: the prepared statements, the op's context and the run. */
type Scope = { readonly s: Statements; readonly ctx: LearnCtx; readonly run: LearnRun };
/** One rung in flight: its key, its stored trailing rejected run and its stored row. */
type RungCtx = {
  readonly scope: Scope;
  readonly key: string;
  readonly rung: LearnRungRow;
  readonly trailing: readonly TrailingRow[];
  readonly row: LearnRow | null;
};
type SampleInput = {
  readonly ts: number;
  readonly ratio: number;
  readonly before: number | null;
  readonly after: number | null;
  readonly accepted: 0 | 1;
  readonly source: 'run' | 'rebase';
  readonly checkId: number | null;
  readonly rebaseOf: number | null;
};
type Applied = { readonly outlier: OutlierEvent | null; readonly rebase: RebaseEvent | null };
type RungResult =
  | { readonly kind: 'no-key' }
  | { readonly kind: 'idle' }
  | { readonly kind: 'sampled'; readonly applied: Applied };
type SampledStep = Exclude<LearnStep, { readonly kind: 'skip' }>;

/** The key's newest 200 accepted ratios, oldest first. */
const windowOf = (s: Statements, args: KeyArgs): number[] =>
  WindowRowsSchema.parse(s.window.all(...args))
    .map((row) => row.ratio)
    .reverse();

/** The rejected samples newer than the key's newest accepted one, oldest first. */
const trailingOf = (s: Statements, args: KeyArgs): TrailingRow[] => {
  const after = NewestAcceptedSchema.parse(s.newestAccepted.get(...args))?.id ?? 0;
  return TrailingRowsSchema.parse(s.trailing.all(...args))
    .filter((row) => row.id > after)
    .reverse();
};

const rowOf = (s: Statements, run: LearnRun, key: string): LearnRow | null => {
  const found = StoredRowSchema.parse(s.row.get(run.league, run.category, key));
  return found === undefined ? null : { ewma: found.drop_ratio_ewma, samples: found.samples };
};

const insertSample = (scope: Scope, key: string, sample: SampleInput): number =>
  Number(
    scope.s.insertSample.run(
      scope.ctx.gen,
      sample.ts,
      scope.run.league,
      scope.run.category,
      key,
      sample.ratio,
      sample.before,
      sample.after,
      sample.accepted,
      sample.source,
      sample.checkId,
      sample.rebaseOf,
      scope.ctx.nowMs,
    ).lastInsertRowid,
  );

const upsertRow = (scope: Scope, key: string, row: LearnRow): void => {
  scope.s.upsertRow.run(
    scope.run.league,
    scope.run.category,
    key,
    row.ewma,
    row.samples,
    scope.ctx.nowMs,
  );
};

const ownSample = (scope: Scope, rung: LearnRungRow, ratio: number): SampleInput => ({
  ts: scope.run.ts,
  ratio,
  before: rung.totalBefore,
  after: rung.totalAfter,
  accepted: 0,
  source: 'run',
  checkId: scope.run.checkId,
  rebaseOf: null,
});

/** R8, E-S13-4: one accepted copy per run sample, in id order; the rejected rows stay at 0. */
const rebaseInto = (
  rc: RungCtx,
  step: Extract<LearnStep, { readonly kind: 'rebase' }>,
): RebaseEvent => {
  const { scope, key, rung } = rc;
  const id = insertSample(scope, key, ownSample(scope, rung, step.ratio));
  const own: TrailingRow = {
    id,
    ts: scope.run.ts,
    ratio: step.ratio,
    totalBefore: rung.totalBefore,
    totalAfter: rung.totalAfter,
    checkId: scope.run.checkId,
  };
  for (const original of [...rc.trailing, own]) {
    insertSample(scope, key, {
      ts: original.ts,
      ratio: original.ratio,
      before: original.totalBefore,
      after: original.totalAfter,
      accepted: 1,
      source: 'rebase',
      checkId: original.checkId,
      rebaseOf: original.id,
    });
  }
  upsertRow(scope, key, step.row);
  return { key, run: step.run, from: rc.row?.ewma ?? null, to: step.row.ewma };
};

/** Writes one answered rung (accept, reject or rebase) and returns the R40 event it raised. */
const applyStep = (rc: RungCtx, step: SampledStep): Applied => {
  const { scope, key, rung } = rc;
  if (step.kind === 'rebase') {
    return { outlier: null, rebase: rebaseInto(rc, step) };
  }
  const own = ownSample(scope, rung, step.ratio);
  if (step.kind === 'accept') {
    insertSample(scope, key, { ...own, accepted: 1 });
    upsertRow(scope, key, step.row);
    return { outlier: null, rebase: null };
  }
  insertSample(scope, key, own);
  return { outlier: { key, ratio: step.ratio, median: step.median, run: step.run }, rebase: null };
};

const learnRung = (scope: Scope, rung: LearnRungRow): RungResult => {
  const { s, ctx, run } = scope;
  const key = ctx.learner.keyOf(rung);
  if (key === null) {
    return { kind: 'no-key' };
  }
  const args: KeyArgs = [ctx.gen, run.league, run.category, key];
  const history = windowOf(s, args);
  const trailing = trailingOf(s, args);
  const row = rowOf(s, run, key);
  const step = ctx.learner.learn({ history, trailing: trailing.map((t) => t.ratio), row }, rung);
  if (step.kind === 'skip') {
    return { kind: step.why === 'no-key' ? 'no-key' : 'idle' };
  }
  return { kind: 'sampled', applied: applyStep({ scope, key, rung, trailing, row }, step) };
};

const present = <T>(items: readonly (T | null)[]): T[] =>
  items.filter((item): item is T => item !== null);

/**
 * The synchronous body of one run's learning at generation `ctx.gen` (R9: each rung sees the samples the earlier ones
 * wrote). The rebuild reuses it inside its own transaction.
 */
export const learnInto = (db: Database.Database, ctx: LearnCtx, run: LearnRun): LearnReport => {
  const scope: Scope = { s: statementsOf(db), ctx, run };
  const results = run.rungs.map((rung) => learnRung(scope, rung));
  const noKey = results.filter((result) => result.kind === 'no-key').length;
  const applied = results.flatMap((result) => (result.kind === 'sampled' ? [result.applied] : []));
  scope.s.insertRun.run(
    ctx.gen,
    run.checkId,
    'learned',
    run.rungs.length,
    applied.length,
    ctx.nowMs,
    noKey > 0 ? `no-key ${String(noKey)}` : null,
  );
  return {
    kind: 'learned',
    rungs: run.rungs.length,
    samples: applied.length,
    noKey,
    outliers: present(applied.map((a) => a.outlier)),
    rebases: present(applied.map((a) => a.rebase)),
  };
};

/** Rough bytes of a run's op for the writer's queue bound (S5 R20). */
const bytesOf = (run: LearnRun): number => 256 + run.rungs.length * 128;

/**
 * One run as one op (plan decision P5): no `onFirstFailure`, and the op records whether its own `run` threw, so the
 * caller can tell an op failure (S5 R7) from a retryable store failure.
 */
export const learnRunOp = (
  ctx: { readonly gen: number; readonly nowMs: number; readonly learner: StoreLearner },
  run: LearnRun,
): SqlOp & { readonly report: () => LearnReport | null; readonly threw: () => boolean } => {
  let report: LearnReport | null = null;
  let threw = false;
  return {
    kind: 'liquidity.learn',
    bytes: bytesOf(run),
    row: { check_id: run.checkId },
    run: (db) => {
      report = null;
      try {
        report = learnInto(db, ctx, run);
      } catch (error) {
        threw = true;
        throw error;
      }
    },
    report: () => report,
    threw: () => threw,
  };
};

/** R11, R15a: a consumed run's `liquidity_runs` row, no sample. */
export const consumeInto = (db: Database.Database, entry: ConsumeEntry, nowMs: number): void => {
  db.prepare(INSERT_RUN_SQL).run(entry.gen, entry.checkId, entry.kind, 0, 0, nowMs, entry.detail);
};

export const consumeOp = (
  entry: ConsumeEntry,
  nowMs: number,
): SqlOp & { readonly threw: () => boolean } => {
  let threw = false;
  return {
    kind: 'liquidity.consume',
    bytes: 256,
    row: { check_id: entry.checkId, kind: entry.kind },
    run: (db) => {
      try {
        consumeInto(db, entry, nowMs);
      } catch (error) {
        threw = true;
        throw error;
      }
    },
    threw: () => threw,
  };
};
