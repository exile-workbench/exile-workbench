// @layer unit. S18 R26, R33, AC26 (the schema half), AC31: the report's assembly, its sample size and graded flag, and the run stamp.
import { describe, expect, it } from 'vitest';
import type { Pair } from './grade.ts';
import { ChaosSchema } from '@exile-workbench/contracts';
import { chanceOf } from './chance.ts';
import type { PagePair } from './repeats.ts';
import { buildReport, GradeReportSchema, runStamp, type SourcePairs } from './report.ts';

const pair = (arm: string, source: string, checkId: number): Pair => ({
  arm,
  source,
  checkId,
  category: 'Rings',
  item: 'Ruby Ring',
  low: 100 + checkId,
  truth: 100,
});

const BASE = {
  league: 'Dawn',
  at: Date.UTC(2026, 9, 31, 6, 9, 3, 120),
  rule: { file: 'truth-rule-v1.json', sha256: 'a'.repeat(64) },
  window: { byStatus: { ok: 3 }, exported: 0 },
  parquet: { compacted: 0, upToDate: 0, deferred: 0, failed: 0, stale: 0, skippedLines: 0 },
  absentTables: [],
  bar: 2,
  worst: 1,
  ruleSources: ['vanish', 'ledger', 'note', 'old-note', 'harvest'],
} as const;

const empty = (arm: string, source: string): SourcePairs => ({
  arm,
  source,
  pairs: [],
  counts: {},
});

describe('buildReport', () => {
  it('a report over two arms parses by GradeReportSchema, sampleSize is the sum of pairs, graded is true only when some grade is decided, and an empty input builds graded false with every source at 0 pairs', () => {
    const sources: SourcePairs[] = [
      {
        arm: 'rules-v1',
        source: 'note',
        pairs: [pair('rules-v1', 'note', 1), pair('rules-v1', 'note', 2)],
        counts: { unconverted: 1 },
      },
      { arm: 'rules-v1', source: 'vanish', pairs: [pair('rules-v1', 'vanish', 3)], counts: {} },
      {
        arm: 'old-pricer',
        source: 'harvest',
        pairs: [pair('old-pricer', 'harvest', 4)],
        counts: { stale: 2 },
      },
      empty('old-pricer', 'old-note'),
    ];
    const report = buildReport({ ...BASE, sources });
    expect(GradeReportSchema.safeParse(report).success).toBe(true);
    expect(report.sampleSize).toBe(4);
    expect(report.graded).toBe(true);
    expect(report.at).toBe('2026-10-31T06:09:03.120Z');
    expect(report.arms.map((a) => [a.arm, a.sources.map((s) => s.source)])).toEqual([
      ['old-pricer', ['old-note', 'harvest']],
      ['rules-v1', ['vanish', 'note']],
    ]);
    expect(report.arms[1]?.sources[1]?.worst.map((w) => w.checkId)).toEqual([2]);

    const under = buildReport({ ...BASE, bar: 3, sources });
    expect(under.graded).toBe(false);

    const none = buildReport({
      ...BASE,
      sources: [
        empty('rules-v1', 'vanish'),
        empty('rules-v1', 'ledger'),
        empty('old-pricer', 'harvest'),
      ],
    });
    expect(GradeReportSchema.safeParse(none).success).toBe(true);
    expect(none.graded).toBe(false);
    expect(none.sampleSize).toBe(0);
    expect(none.arms.flatMap((a) => a.sources.map((s) => s.pairs))).toEqual([0, 0, 0]);
    expect(GradeReportSchema.safeParse({ ...none, extra: 1 }).success).toBe(false);
  });
});

describe('buildReport under rule v2', () => {
  const shuffle = { runs: 200, seed: 1, maxShare: 0.05 } as const;
  const pageOf = (checkId: number, gone: readonly [boolean, boolean]): PagePair => ({
    rule: 'truth-rule-v2',
    arm: 'rules-v2',
    checkId,
    category: checkId % 2 === 0 ? 'Boots' : 'Gloves',
    item: 'Ruby Ring',
    low: 10,
    asks: [
      { chaos: ChaosSchema.parse(5), gone: gone[0] },
      { chaos: ChaosSchema.parse(20), gone: gone[1] },
    ],
  });
  const reportOf = (pages: readonly PagePair[]) =>
    buildReport({
      ...BASE,
      bar: 20,
      worst: 1,
      shuffle,
      sources: [
        { arm: 'rules-v2', source: 'vanish', pages, shuffle, counts: { overlap: 3 } },
        { arm: 'rules-v2', source: 'note', pairs: [pair('rules-v2', 'note', 3)], counts: {} },
      ],
    });

  it('the vanish source prints its pages, their score beside the shuffled one and its samples per category, and a score its shuffles reach leaves the report ungraded', () => {
    const ids = Array.from({ length: 24 }, (_, i) => i + 1);
    const report = reportOf(ids.map((id) => pageOf(id, [true, false])));
    expect(GradeReportSchema.parse(report)).toEqual(report);
    expect([report.graded, report.sampleSize]).toEqual([true, 25]);
    expect(report.arms[0]?.sources[0]).toMatchObject({
      source: 'vanish',
      truth: 'vanish-rate',
      pairs: 24,
      counts: { overlap: 3 },
      pooled: { n: 24, decided: true, chance: { score: 1 } },
      categories: [
        { category: 'Boots', n: 12, decided: false },
        { category: 'Gloves', n: 12, decided: false },
      ],
      worst: [{ checkId: 1 }],
    });

    const none = reportOf(
      ids.map((id) => pageOf(id, id % 2 === 0 ? [true, false] : [false, true])),
    );
    expect(GradeReportSchema.parse(none)).toEqual(none);
    expect(none.graded).toBe(false);
    expect(none.arms[0]?.sources[0]?.pooled).toMatchObject({
      decided: false,
      chance: { score: 0 },
    });
  });

  it('over 40 worlds of noise with 11 categories graded follows the pooled grade, though many hold a decided category', () => {
    const worlds: {
      readonly graded: boolean;
      readonly pooled: boolean;
      readonly category: boolean;
    }[] = [];
    const quick = { runs: 100, seed: 1, maxShare: 0.05 } as const;
    // One seeded stream of coin flips labels every page: which of its two asks vanished.
    const world = (rng: () => number): number => {
      const pages = Array.from({ length: 88 }, (_, i) => ({
        ...pageOf(i + 1, rng() < 0.5 ? [true, false] : [false, true]),
        category: `c${String(i % 11)}`,
      }));
      const report = buildReport({
        ...BASE,
        bar: 8,
        shuffle: quick,
        sources: [{ arm: 'rules-v2', source: 'vanish', pages, shuffle: quick, counts: {} }],
      });
      const grade = report.arms[0]?.sources[0];
      worlds.push({
        graded: report.graded,
        pooled: grade?.pooled.decided === true,
        category: grade?.categories.some((c) => c.decided) === true,
      });
      return 0;
    };
    chanceOf(0, world, { runs: 40, seed: 7, maxShare: 1 });
    expect(worlds.map((w) => w.graded)).toEqual(worlds.map((w) => w.pooled));
    expect(worlds.filter((w) => w.graded).length).toBeLessThanOrEqual(5);
    expect(worlds.filter((w) => w.category).length).toBeGreaterThan(5);
  });

  it('a truth source is held against its shuffles too', () => {
    const blind = Array.from({ length: 20 }, (_, i) => pair('rules-v2', 'note', i + 1));
    const report = buildReport({
      ...BASE,
      bar: 20,
      shuffle,
      sources: [{ arm: 'rules-v2', source: 'note', pairs: blind, counts: {} }],
    });
    expect(report.arms[0]?.sources[0]?.pooled).toMatchObject({
      decided: false,
      chance: { score: 1, shuffled: 1, shuffledAtLeast: 1 },
    });
    expect(report.graded).toBe(false);
  });
});

describe('buildReport sources', () => {
  it("M2 review C-W2: each arm's sources follow the rule file's sources order, and a source the rule lacks is not graded", () => {
    const report = buildReport({
      ...BASE,
      ruleSources: ['note', 'vanish'],
      sources: [
        { arm: 'rules-v1', source: 'vanish', pairs: [pair('rules-v1', 'vanish', 1)], counts: {} },
        { arm: 'rules-v1', source: 'ledger', pairs: [pair('rules-v1', 'ledger', 2)], counts: {} },
        { arm: 'rules-v1', source: 'note', pairs: [pair('rules-v1', 'note', 3)], counts: {} },
      ],
    });
    expect(report.arms.map((a) => [a.arm, a.sources.map((s) => s.source)])).toEqual([
      ['rules-v1', ['note', 'vanish']],
    ]);
    expect(report.sampleSize).toBe(2);
  });
});

describe('runStamp', () => {
  it('2026-10-31T06:09:03.120Z and run id 0123abcd... answer 20261031T060903Z-0123abcd', () => {
    expect(runStamp(Date.UTC(2026, 9, 31, 6, 9, 3, 120), '0123abcd4567ef890123abcd4567ef89')).toBe(
      '20261031T060903Z-0123abcd',
    );
  });
});
