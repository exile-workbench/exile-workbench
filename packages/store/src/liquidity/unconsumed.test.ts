// @layer unit. S13 R14, AC15: the unconsumed-runs heavy read selects the rungs only and reads by the rowid range.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { itemHash, LeagueIdSchema } from '@exile-workbench/contracts';
import { fullSchemaDb } from '../../testing/full-schema.ts';
import { insertAskOp, type AskRecord } from '../pricing/queries.ts';
import { defineHeavyRead } from '../read-worker/types.ts';
import { UNCONSUMED_RUNS, UNCONSUMED_SQL, UnconsumedRunsSchema } from './unconsumed.ts';

const NOW = Date.UTC(2026, 9, 30, 12, 0, 0);
const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const KINDS = ['run', 'refused', 'run', 'hung_up'] as const;
const PlanRowsSchema = z.array(z.object({ detail: z.string() }));

const copyOf = (n: number): string =>
  `Sapphire Ring ${String(n)}${n % 2 === 0 ? '\n+12% to Cold Resistance (added rune)' : ''}`;

const ask = (n: number): AskRecord => {
  const kind = KINDS[n % KINDS.length] ?? 'run';
  const run = kind === 'run';
  return {
    kind,
    rulesV: null,
    ownKey: null,
    ts: NOW + n,
    runId: run ? `run-${String(n)}` : null,
    replayOf: null,
    league: LEAGUE,
    origin: n % 8 === 2 ? 'background' : 'panel',
    // Each row its own copy (a rune line on the even ones): no item identity reaches the learner (S13 R14).
    itemHash: itemHash(copyOf(n)),
    itemText: copyOf(n),
    rung0Hash: run ? 'rung0-ring' : null,
    category: n % 5 === 0 ? null : 'ring',
    status: run ? 'ok' : null,
    answer: run
      ? JSON.stringify({
          listings: ['x'.repeat(50)],
          rungs: [{ droppedId: `d${String(n)}`, totalBefore: 1, totalAfter: 2 }],
        })
      : null,
    answerV: run ? 1 : null,
    refusal: kind === 'refused' ? 'unique_jewel' : null,
    searches: 1,
    fetches: 1,
  };
};

describe('unconsumed runs', () => {
  it("the compiled SQL selects json_extract(answer, '$.rungs') and no bare answer column, EXPLAIN QUERY PLAN shows a SEARCH of price_checks by the integer primary key and no SCAN, and over 120 rows of mixed kinds it answers the run rows above afterId in id order, at most limit, with ts, league, category, origin, answerV and rungs as text", () => {
    const db = fullSchemaDb();
    for (let n = 1; n <= 120; n += 1) {
      insertAskOp(ask(n)).run(db);
    }
    const read = defineHeavyRead(UNCONSUMED_RUNS);

    expect(UNCONSUMED_SQL).toContain(`json_extract("answer", '$.rungs')`);
    expect(UNCONSUMED_SQL.replace(`json_extract("answer", '$.rungs')`, '')).not.toMatch(/"answer"/);
    const plan = PlanRowsSchema.parse(db.prepare(`EXPLAIN QUERY PLAN ${UNCONSUMED_SQL}`).all(0, 50))
      .map((row) => row.detail)
      .join(' | ');
    expect(plan).toMatch(/SEARCH price_checks USING INTEGER PRIMARY KEY/);
    expect(plan).not.toMatch(/SCAN/);

    const page = UnconsumedRunsSchema.parse(read.run(db, { afterId: 10, limit: 50 }));
    const expectedIds = Array.from({ length: 120 }, (_, i) => i + 1)
      .filter((n) => n > 10 && KINDS[n % KINDS.length] === 'run')
      .slice(0, 50);
    expect(page.map((row) => row.id)).toEqual(expectedIds);
    const [first] = page;
    expect(first).toEqual({
      id: 12,
      ts: NOW + 12,
      league: 'Rise of the Abyssal',
      category: 'ring',
      origin: 'panel',
      answerV: 1,
      rungs: JSON.stringify([{ droppedId: 'd12', totalBefore: 1, totalAfter: 2 }]),
    });
    expect(page.find((row) => row.id === 20)?.category).toBeNull();
    expect(page.find((row) => row.id === 18)?.origin).toBe('background');
    expect(() => read.run(db, { afterId: -1, limit: 50 })).toThrow(/params refused/);
    expect(() => read.run(db, { afterId: 0, limit: 51 })).toThrow(/params refused/);
  });
});
