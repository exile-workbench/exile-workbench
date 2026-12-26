// S13 R14: the drain's heavy read: the run rows above a check id in id order, with the rungs as JSON text and never
// the whole answer (a run's answer holds its listings).
import { z } from 'zod';
import type { HeavyRead } from '../read-worker/types.ts';

// Spelled out, not z.infer: isolatedDeclarations needs each exported schema's type written down.
/** One `price_checks` run row as the learner reads it: `rungs` is `json_extract(answer, '$.rungs')`. */
export type UnconsumedRun = {
  id: number;
  ts: number;
  league: string | null;
  category: string | null;
  origin: string;
  answerV: number | null;
  rungs: string | null;
};

const UnconsumedRunSchema: z.ZodType<UnconsumedRun> = z.strictObject({
  id: z.number().int(),
  ts: z.number().int(),
  league: z.string().nullable(),
  category: z.string().nullable(),
  origin: z.string(),
  answerV: z.number().int().nullable(),
  rungs: z.string().nullable(),
});

export const UnconsumedRunsSchema: z.ZodType<UnconsumedRun[]> = z.array(UnconsumedRunSchema);

/** The run rows above `afterId` (a rowid range of the integer primary key), at most `limit`. */
export const UNCONSUMED_SQL =
  'SELECT "id", "ts", "league", "category", "origin", "answer_v" AS "answerV", json_extract("answer", \'$.rungs\') AS "rungs" FROM "price_checks" WHERE "kind" = \'run\' AND "id" > ? ORDER BY "id" LIMIT ?';

/** R14: at most 50 rows per call. */
export const UNCONSUMED_RUNS: HeavyRead<{ afterId: number; limit: number }, UnconsumedRun[]> = {
  name: 'liquidity.unconsumed',
  sample: { afterId: 0, limit: 50 },
  params: z.strictObject({
    afterId: z.number().int().min(0),
    limit: z.number().int().min(1).max(50),
  }),
  run: (db, { afterId, limit }) =>
    UnconsumedRunsSchema.parse(db.prepare(UNCONSUMED_SQL).all(afterId, limit)),
} as const;
