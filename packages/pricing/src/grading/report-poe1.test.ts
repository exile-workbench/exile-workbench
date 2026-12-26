// @layer unit. S30 R7: the report names its game: poe1 when asked, poe2 when absent, anything else fails the schema.
import { describe, expect, it } from 'vitest';
import { buildReport, GradeReportSchema } from './report.ts';

const INPUT = {
  league: 'Mercenaries',
  at: Date.UTC(2026, 10, 30, 6, 0, 0),
  rule: { file: 'truth-rule-v1.json', sha256: 'a'.repeat(64) },
  sources: [{ arm: 'rules-v1', source: 'vanish', pairs: [], counts: { market: 0, scan: 0 } }],
  window: { byStatus: {}, exported: 0 },
  parquet: { compacted: 0, upToDate: 0, deferred: 0, failed: 0, stale: 0, skippedLines: 0 },
  absentTables: [],
  bar: 20,
  worst: 40,
  ruleSources: ['vanish', 'ledger', 'note'],
} as const;

describe('buildReport per game', () => {
  it('game poe1 parses, absent reads poe2, and poe3 fails the schema', () => {
    const poe1 = buildReport({ ...INPUT, game: 'poe1' });
    expect(GradeReportSchema.parse(poe1)).toEqual(poe1);
    expect(poe1.game).toBe('poe1');
    const poe2 = buildReport(INPUT);
    expect(poe2).toEqual({ ...poe1, game: 'poe2' });
    expect(GradeReportSchema.safeParse(poe2).success).toBe(true);
    const wrong = GradeReportSchema.safeParse({ ...poe2, game: 'poe3' });
    expect(wrong.error?.issues.map((i) => i.path)).toEqual([['game']]);
  });
});
