// @layer unit. S13 R2, R8, R9, R10, R41, AC43, AC45: the learn op over a scripted learner on the guarded full schema.
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { fullSchemaDb } from '../../testing/full-schema.ts';
import { MUTABLE_TABLES } from '../mutable-tables.ts';
import { guardWriterDb } from '../writer/guarded-db.ts';
import {
  learnRunOp,
  NEWEST_ACCEPTED_SQL,
  ROW_SQL,
  TRAILING_SQL,
  WINDOW_SQL,
  type LearnRun,
  type LearnRungRow,
  type LearnStep,
  type StoreLearner,
} from './learn-op.ts';

const NOW = 1_800_000_000_000;
const TS = 1_799_000_000_000;

type Seen = {
  readonly key: string | null;
  readonly history: readonly number[];
  readonly trailing: readonly number[];
};

/** A learner that answers its script in order and records what the op handed it. */
const scripted = (steps: readonly LearnStep[]): { learner: StoreLearner; seen: Seen[] } => {
  const seen: Seen[] = [];
  let next = 0;
  const keyOf = (rung: LearnRungRow): string | null => {
    if (rung.droppedKey !== undefined && rung.droppedKey !== '') {
      return rung.droppedKey;
    }
    return rung.droppedId === '' ? null : rung.droppedId;
  };
  return {
    seen,
    learner: {
      keyOf,
      learn: (input, rung) => {
        seen.push({ key: keyOf(rung), history: input.history, trailing: input.trailing });
        const step = steps[next];
        next += 1;
        if (step === undefined) {
          throw new Error('the script ran out');
        }
        return step;
      },
    },
  };
};

const guarded = (): { readonly raw: Database.Database; readonly db: Database.Database } => {
  const raw = fullSchemaDb();
  return { raw, db: guardWriterDb(raw, MUTABLE_TABLES) };
};

const rung = (droppedId: string, totalBefore = 1, totalAfter = 3): LearnRungRow => ({
  droppedId,
  totalBefore,
  totalAfter,
});

const runOf = (rungs: readonly LearnRungRow[], over: Partial<LearnRun> = {}): LearnRun => ({
  checkId: 7,
  ts: TS,
  league: 'L',
  category: 'Ring',
  rungs,
  ...over,
});

/** One op in one transaction, as the writer runs it. */
const runInTransaction = (db: Database.Database, op: ReturnType<typeof learnRunOp>): void => {
  db.exec('BEGIN');
  op.run(db);
  db.exec('COMMIT');
};

const SampleRowsSchema = z.array(
  z.object({
    id: z.number(),
    gen: z.number(),
    ts: z.number(),
    ratio: z.number(),
    accepted: z.number(),
    source: z.string(),
    check_id: z.number().nullable(),
    rebase_of: z.number().nullable(),
    learned_at: z.number(),
  }),
);
const PlanRowsSchema = z.array(z.object({ detail: z.string() }));

const samplesOf = (raw: Database.Database): z.output<typeof SampleRowsSchema> =>
  SampleRowsSchema.parse(
    raw
      .prepare(
        'SELECT "id", "gen", "ts", "stat_id", "ratio", "accepted", "source", "check_id", "rebase_of", "learned_at" FROM "liquidity_samples" ORDER BY "id"',
      )
      .all(),
  );

const SCRIPT = [
  { kind: 'accept', ratio: 2, row: { ewma: 2, samples: 1 } },
  { kind: 'reject', ratio: 9, median: 2, run: 1 },
  { kind: 'reject', ratio: 10, median: 2, run: 2 },
  { kind: 'rebase', ratio: 11, row: { ewma: 10, samples: 3 }, run: 3 },
  { kind: 'skip', why: 'zero-zero' },
] as const satisfies readonly LearnStep[];

describe('learn op', () => {
  it("a scripted learner's accept, reject, rebase and skip answers are written as samples, rows and one liquidity_runs row in one transaction, each later rung of the run reading the samples the earlier ones wrote", () => {
    const { raw, db } = guarded();
    const { learner, seen } = scripted(SCRIPT);
    const op = learnRunOp(
      { gen: 1, nowMs: NOW, learner },
      runOf([rung('a'), rung('a'), rung('a'), rung('a'), rung('a', 0, 0)]),
    );
    runInTransaction(db, op);

    expect(seen.map((s) => [s.history, s.trailing])).toEqual([
      [[], []],
      [[2], []],
      [[2], [9]],
      [[2], [9, 10]],
      [[2, 9, 10, 11], []],
    ]);
    expect(
      raw
        .prepare(
          'SELECT "gen", "check_id", "kind", "rungs", "samples", "at", "detail" FROM "liquidity_runs"',
        )
        .all(),
    ).toEqual([
      { gen: 1, check_id: 7, kind: 'learned', rungs: 5, samples: 4, at: NOW, detail: null },
    ]);
    expect(op.report()).toEqual({
      kind: 'learned',
      rungs: 5,
      samples: 4,
      noKey: 0,
      outliers: [
        { key: 'a', ratio: 9, median: 2, run: 1 },
        { key: 'a', ratio: 10, median: 2, run: 2 },
      ],
      rebases: [{ key: 'a', run: 3, from: 2, to: 10 }],
    });
    expect(op.threw()).toBe(false);
  });

  it('a rebase answer appends one rebase row per run sample with its ratio, accepted 1 and rebase_of its id, leaves the rejected rows at 0 and sets the row to the answered one', () => {
    const { raw, db } = guarded();
    const { learner } = scripted(SCRIPT.slice(0, 4));
    runInTransaction(
      db,
      learnRunOp(
        { gen: 1, nowMs: NOW, learner },
        runOf([rung('a'), rung('a'), rung('a'), rung('a')]),
      ),
    );

    expect(samplesOf(raw).map((r) => [r.id, r.ratio, r.accepted, r.source, r.rebase_of])).toEqual([
      [1, 2, 1, 'run', null],
      [2, 9, 0, 'run', null],
      [3, 10, 0, 'run', null],
      [4, 11, 0, 'run', null],
      [5, 9, 1, 'rebase', 2],
      [6, 10, 1, 'rebase', 3],
      [7, 11, 1, 'rebase', 4],
    ]);
    expect(
      raw.prepare('SELECT "drop_ratio_ewma", "samples", "updated_at" FROM "mod_liquidity"').all(),
    ).toEqual([{ drop_ratio_ewma: 10, samples: 3, updated_at: NOW }]);
  });

  it("each sample's ts is the run's ts and learned_at the op's wall clock, and a sample of generation 1 is invisible to a generation-2 op", () => {
    const { raw, db } = guarded();
    runInTransaction(
      db,
      learnRunOp(
        { gen: 1, nowMs: NOW, learner: scripted(SCRIPT.slice(0, 1)).learner },
        runOf([rung('a')]),
      ),
    );
    const second = scripted([{ kind: 'accept', ratio: 3, row: { ewma: 3, samples: 1 } }]);
    runInTransaction(
      db,
      learnRunOp(
        { gen: 2, nowMs: NOW + 5, learner: second.learner },
        runOf([rung('a')], { checkId: 8, ts: TS - 7_200_000 }),
      ),
    );

    expect(second.seen).toEqual([{ key: 'a', history: [], trailing: [] }]);
    expect(samplesOf(raw).map((r) => [r.gen, r.ts, r.learned_at, r.check_id])).toEqual([
      [1, TS, NOW, 7],
      [2, TS - 7_200_000, NOW + 5, 8],
    ]);
  });

  it("with 250 accepted samples on a key the learner's history holds the newest 200, and EXPLAIN QUERY PLAN of the window, trailing and row reads shows a SEARCH on the samples index and the primary key and no SCAN and no TEMP B-TREE", () => {
    const { raw, db } = guarded();
    const insert = raw.prepare(
      'INSERT INTO "liquidity_samples" ("gen", "ts", "league", "category", "stat_id", "ratio", "total_before", "total_after", "accepted", "source", "check_id", "rebase_of", "learned_at") VALUES (1, 0, \'L\', \'Ring\', \'a\', ?, 0, 0, 1, \'run\', NULL, NULL, 0)',
    );
    // The 50 oldest far apart (1000), the newest 200 at 2: reading the old ones would move the verdict.
    for (let n = 1; n <= 250; n += 1) {
      insert.run(n <= 50 ? 1000 : 2);
    }
    const { learner, seen } = scripted([
      { kind: 'accept', ratio: 2, row: { ewma: 2, samples: 1 } },
    ]);
    runInTransaction(db, learnRunOp({ gen: 1, nowMs: NOW, learner }, runOf([rung('a')])));

    expect(seen[0]?.history).toHaveLength(200);
    expect(new Set(seen[0]?.history)).toEqual(new Set([2]));
    for (const sql of [WINDOW_SQL, TRAILING_SQL, NEWEST_ACCEPTED_SQL, ROW_SQL]) {
      const params = sql === ROW_SQL ? ['L', 'Ring', 'a'] : [1, 'L', 'Ring', 'a'];
      const plan = PlanRowsSchema.parse(raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params))
        .map((row) => row.detail)
        .join(' | ');
      expect(plan, sql).toMatch(/SEARCH/);
      expect(plan, sql).not.toMatch(/SCAN|TEMP B-TREE/);
    }
  });
});
