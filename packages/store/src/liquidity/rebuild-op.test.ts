// @layer unit. S13 R16, R18, R19 and spec gap G1: the rebuild op on the guarded full schema.
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { itemHash, LeagueIdSchema, parseJson } from '@exile-workbench/contracts';
import { fullSchemaDb } from '../../testing/full-schema.ts';
import { MUTABLE_TABLES } from '../mutable-tables.ts';
import { insertAskOp, type AskRecord } from '../pricing/queries.ts';
import { guardWriterDb } from '../writer/guarded-db.ts';
import { learnRunOp, type LearnRungRow, type StoreLearner } from './learn-op.ts';
import { rebuildOp, type ParseRun } from './rebuild-op.ts';
import type { Seed } from './seed-lines.ts';

const NOW = 1_800_000_000_000;
const LEAGUE = LeagueIdSchema.parse('L');

/** A learner that accepts every rung with its ratio as the row, keyed by droppedId. */
const accepting = {
  keyOf: (rung) => (rung.droppedId === '' ? null : rung.droppedId),
  learn: (input, rung) => {
    const ratio = (rung.totalAfter + 1) / (rung.totalBefore + 1);
    return { kind: 'accept', ratio, row: { ewma: ratio, samples: (input.row?.samples ?? 0) + 1 } };
  },
} as const satisfies StoreLearner;

const RungsSchema = z.array(
  z.object({ droppedId: z.string(), totalBefore: z.number(), totalAfter: z.number() }),
);

const rungsOf = (text: string | null): LearnRungRow[] => {
  const parsed = parseJson(text ?? '[]', RungsSchema, 'rungs');
  if (!parsed.ok) {
    throw new Error('the test run holds unreadable rungs');
  }
  return parsed.value;
};

const parseRun: ParseRun = (row) =>
  row.origin === 'background'
    ? { kind: 'consume', entry: { checkId: row.id, kind: 'skipped', detail: 'background' } }
    : {
        kind: 'learn',
        run: {
          checkId: row.id,
          ts: row.ts,
          league: row.league ?? '',
          category: row.category ?? '',
          rungs: rungsOf(row.rungs),
        },
      };

const ask = (n: number, rungs: readonly LearnRungRow[]): AskRecord => ({
  kind: 'run',
  rulesV: null,
  ownKey: null,
  ts: NOW - 1000 + n,
  runId: `run-${String(n)}`,
  replayOf: null,
  league: LEAGUE,
  origin: 'panel',
  itemHash: itemHash('Ring'),
  itemText: 'Ring',
  rung0Hash: 'r0',
  category: 'Ring',
  status: 'ok',
  answer: JSON.stringify({ rungs }),
  answerV: 1,
  refusal: null,
  searches: 1,
  fetches: 1,
});

const SEED = {
  rows: [
    { league: 'L', category: 'Ring', statId: 'a', ewma: 2, samples: 5, updatedAt: 100 },
    { league: 'L', category: 'Ring', statId: 'b', ewma: 3, samples: 1, updatedAt: null },
  ],
  samples: [1, 2, 3].map((id) => ({
    id,
    ts: 500 + id,
    league: 'L',
    category: 'Ring',
    statId: 'a',
    ratio: 2,
    totalBefore: 1,
    totalAfter: 3,
    accepted: id === 3 ? 0 : 1,
  })),
  badLines: 0,
  nullRows: 0,
} as const satisfies Seed;

const setup = (): { raw: Database.Database; db: Database.Database } => {
  const raw = fullSchemaDb();
  const db = guardWriterDb(raw, MUTABLE_TABLES);
  // Generation 1: one learned run on key z, which the seed does not hold.
  db.exec('BEGIN');
  learnRunOp(
    { gen: 1, nowMs: NOW - 10, learner: accepting },
    {
      checkId: 999,
      ts: 1,
      league: 'L',
      category: 'Ring',
      rungs: [{ droppedId: 'z', totalBefore: 1, totalAfter: 1 }],
    },
  ).run(db);
  db.exec('COMMIT');
  for (let n = 1; n <= 4; n += 1) {
    insertAskOp(
      ask(n, [{ droppedId: n % 2 === 0 ? 'a' : 'c', totalBefore: n, totalAfter: n * 3 }]),
    ).run(raw);
  }
  return { raw, db };
};

const inTransaction = (db: Database.Database, run: () => void): void => {
  db.exec('BEGIN');
  try {
    run();
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
};

const LearnedRowsSchema = z.array(
  z.object({
    league: z.string(),
    category: z.string(),
    stat_id: z.string(),
    drop_ratio_ewma: z.number(),
    samples: z.number(),
  }),
);

const learnedRows = (raw: Database.Database): z.output<typeof LearnedRowsSchema> =>
  LearnedRowsSchema.parse(
    raw
      .prepare(
        'SELECT "league", "category", "stat_id", "drop_ratio_ewma", "samples" FROM "mod_liquidity" ORDER BY "stat_id"',
      )
      .all(),
  );

describe('rebuild op', () => {
  it("over a seed of 2 rows and 3 samples and 4 run rows it writes one rebuild row at generation current + 1, replaces every mod_liquidity row by the seed rows, inserts the samples as export-pg rows of the new generation in old id order with their accepted, ts and totals, then learns the 4 runs into it with 4 liquidity_runs rows, and older generations' rows stay", () => {
    const { raw, db } = setup();
    const op = rebuildOp({ seed: SEED, learner: accepting, nowMs: NOW, parseRun });
    inTransaction(db, () => {
      op.run(db);
    });

    expect(
      raw
        .prepare(
          'SELECT "gen", "check_id", "kind", "samples", "detail" FROM "liquidity_runs" ORDER BY "id"',
        )
        .all(),
    ).toEqual([
      { gen: 1, check_id: 999, kind: 'learned', samples: 1, detail: null },
      {
        gen: 2,
        check_id: null,
        kind: 'rebuild',
        samples: 0,
        detail: JSON.stringify({ seedRows: 2, seedSamples: 3, runs: 4 }),
      },
      ...[1, 2, 3, 4].map((id) => ({
        gen: 2,
        check_id: id,
        kind: 'learned',
        samples: 1,
        detail: null,
      })),
    ]);
    expect(
      raw
        .prepare(
          'SELECT "gen", "ts", "stat_id", "accepted", "source", "total_before", "total_after" FROM "liquidity_samples" WHERE "source" = \'export-pg\' ORDER BY "id"',
        )
        .all(),
    ).toEqual(
      [1, 2, 3].map((id) => ({
        gen: 2,
        ts: 500 + id,
        stat_id: 'a',
        accepted: id === 3 ? 0 : 1,
        source: 'export-pg',
        total_before: 1,
        total_after: 3,
      })),
    );
    expect(
      raw.prepare('SELECT COUNT(*) AS "n" FROM "liquidity_samples" WHERE "gen" = 1').get(),
    ).toEqual({ n: 1 });
    // a: the seed's samples 5, then runs 2 and 4 accepted; b: the seed row; c: runs 1 and 3; z (generation 1 only) gone.
    expect(learnedRows(raw).map((row) => row.stat_id)).toEqual(['a', 'b', 'c']);
    expect(learnedRows(raw)).toContainEqual({
      league: 'L',
      category: 'Ring',
      stat_id: 'a',
      drop_ratio_ewma: 13 / 5,
      samples: 7,
    });
    expect(op.report()).toEqual({
      gen: 2,
      seedRows: 2,
      seedSamples: 3,
      nullRows: 0,
      badLines: 0,
      runs: { learned: 4, skipped: 0, unreadable: 0 },
    });
  });

  it("two rebuilds over the same seed and rows run at different fake wall times leave mod_liquidity rows equal in league, category, stat_id, drop_ratio_ewma and samples (updated_at is the run's wall clock and is not compared, plan decision P13)", () => {
    const { raw, db } = setup();
    inTransaction(db, () => {
      rebuildOp({ seed: SEED, learner: accepting, nowMs: NOW, parseRun }).run(db);
    });
    const first = learnedRows(raw);
    inTransaction(db, () => {
      rebuildOp({ seed: SEED, learner: accepting, nowMs: NOW + 86_400_000, parseRun }).run(db);
    });
    expect(learnedRows(raw)).toEqual(first);
    expect(raw.prepare('SELECT MAX("gen") AS "gen" FROM "liquidity_runs"').get()).toEqual({
      gen: 3,
    });
  });

  it('an op that throws at the third run leaves the previous generation current and no row of the new one', () => {
    const { raw, db } = setup();
    let parsed = 0;
    const throwing: ParseRun = (row) => {
      parsed += 1;
      if (parsed === 3) {
        throw new Error('poison');
      }
      return parseRun(row);
    };
    expect(() => {
      inTransaction(db, () => {
        rebuildOp({ seed: SEED, learner: accepting, nowMs: NOW, parseRun: throwing }).run(db);
      });
    }).toThrow('poison');
    expect(raw.prepare('SELECT MAX("gen") AS "gen" FROM "liquidity_runs"').get()).toEqual({
      gen: 1,
    });
    expect(
      raw.prepare('SELECT COUNT(*) AS "n" FROM "liquidity_samples" WHERE "gen" = 2').get(),
    ).toEqual({ n: 0 });
    expect(learnedRows(raw).map((row) => row.stat_id)).toEqual(['z']);
  });

  it('G1: a run whose learning throws is consumed unreadable inside the rebuild with its partial writes rolled back, and the rebuild commits', () => {
    const { raw, db } = setup();
    const poisoned: StoreLearner = {
      keyOf: accepting.keyOf,
      learn: (input, rung) => {
        if (rung.totalBefore === 2) {
          throw new Error('bad rung');
        }
        return accepting.learn(input, rung);
      },
    };
    const op = rebuildOp({ seed: SEED, learner: poisoned, nowMs: NOW, parseRun });
    inTransaction(db, () => {
      op.run(db);
    });
    expect(
      raw
        .prepare(
          'SELECT "check_id", "kind", "detail" FROM "liquidity_runs" WHERE "gen" = 2 AND "check_id" = 2',
        )
        .get(),
    ).toEqual({
      check_id: 2,
      kind: 'unreadable',
      detail: 'learn failed: bad rung',
    });
    expect(
      raw.prepare('SELECT COUNT(*) AS "n" FROM "liquidity_samples" WHERE "check_id" = 2').get(),
    ).toEqual({ n: 0 });
    expect(op.report()?.runs).toEqual({ learned: 3, skipped: 0, unreadable: 1 });
  });
});
