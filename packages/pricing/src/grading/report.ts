// The grading report (S18 R26, R33): its strict schema, its assembly from the pairs of each arm and source, and the run stamp of its file name.
import { z } from 'zod';
import { GameSchema, type Game } from '@exile-workbench/contracts';
import type { Chance, ShuffleRule } from './chance.ts';
import {
  byCategory,
  categoryGrades,
  compareArms,
  gradeOf,
  worstOf,
  type CategoryGrade,
  type Grade,
  type Pair,
  type WorstRow,
} from './grade.ts';
import { pageGradeOf, worstPages, type PageGrade, type PagePair, type PageRow } from './repeats.ts';

type SourceHead = {
  readonly source: string;
  readonly pairs: number;
  readonly counts: Readonly<Record<string, number>>;
};

type TruthSourceGrade = SourceHead & {
  readonly pooled: Grade;
  readonly categories: readonly CategoryGrade[];
  readonly worst: readonly WorstRow[];
};

/** Rule v2's vanish source (R32): a comparison of vanish rates, so its pairs hold no truth price. */
type PageSourceGrade = SourceHead & {
  readonly truth: 'vanish-rate';
  readonly pooled: PageGrade;
  readonly categories: readonly (PageGrade & { readonly category: string })[];
  readonly worst: readonly PageRow[];
};

type SourceGrade = TruthSourceGrade | PageSourceGrade;

type ArmGrade = { readonly arm: string; readonly sources: readonly SourceGrade[] };

export type ParquetCounts = {
  readonly compacted: number;
  readonly upToDate: number;
  readonly deferred: number;
  readonly failed: number;
  readonly stale: number;
  readonly skippedLines: number;
};

export type GradeWindow = {
  readonly byStatus: Readonly<Record<string, number>>;
  readonly exported: number;
};

export type GradeReport = {
  readonly v: 1;
  readonly game: Game;
  readonly league: string;
  readonly at: string;
  readonly rule: { readonly file: string; readonly sha256: string };
  readonly sampleSize: number;
  readonly graded: boolean;
  readonly window: GradeWindow;
  readonly arms: readonly ArmGrade[];
  readonly parquet: ParquetCounts;
  readonly absentTables: readonly string[];
};

const count = z.int().min(0);
const share = z.number().min(0).max(1);
const counts = z.record(z.string(), count);

const BucketsSchema = z.strictObject({
  'under >4x': count,
  'under 2-4x': count,
  'within 2x': count,
  'over 2-4x': count,
  'over >4x': count,
});

const ChanceSchema: z.ZodType<Chance> = z.strictObject({
  score: z.number(),
  shuffled: z.number(),
  shuffledAtLeast: share,
});

const UndecidedSchema = z.strictObject({
  n: count,
  decided: z.literal(false),
  chance: ChanceSchema.exactOptional(),
});

const DecidedSchema = z.strictObject({
  n: count,
  decided: z.literal(true),
  median: z.number().positive(),
  within2x: share,
  under2x: share,
  over2x: share,
  buckets: BucketsSchema,
  chance: ChanceSchema.exactOptional(),
});

const TallySchema = z.strictObject({ asks: count, vanished: count });

const PageDecidedSchema = z.strictObject({
  n: count,
  decided: z.literal(true),
  chance: ChanceSchema,
  levels: z.strictObject({
    'up to 1x': TallySchema,
    '1-2x': TallySchema,
    '2-4x': TallySchema,
    'over 4x': TallySchema,
  }),
});

const category = z.string();

const WorstSchema = z.strictObject({
  checkId: z.int(),
  category: z.string().nullable(),
  item: z.string(),
  low: z.number().positive(),
  truth: z.number().positive(),
  ratio: z.number().positive(),
});

const PageRowSchema = z.strictObject({
  checkId: z.int(),
  category: z.string().nullable(),
  item: z.string(),
  low: z.number().positive(),
  upToLow: TallySchema,
  overLow: TallySchema,
});

const TruthSourceSchema = z.strictObject({
  source: z.string(),
  pairs: count,
  counts,
  pooled: z.union([UndecidedSchema, DecidedSchema]),
  categories: z.array(
    z.union([UndecidedSchema.extend({ category }), DecidedSchema.extend({ category })]),
  ),
  worst: z.array(WorstSchema),
});

const PageSourceSchema = z.strictObject({
  source: z.string(),
  truth: z.literal('vanish-rate'),
  pairs: count,
  counts,
  pooled: z.union([UndecidedSchema, PageDecidedSchema]),
  categories: z.array(
    z.union([UndecidedSchema.extend({ category }), PageDecidedSchema.extend({ category })]),
  ),
  worst: z.array(PageRowSchema),
});

export const GradeReportSchema: z.ZodType<GradeReport> = z.strictObject({
  v: z.literal(1),
  game: GameSchema,
  league: z.string().min(1),
  at: z.iso.datetime(),
  rule: z.strictObject({ file: z.string().min(1), sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
  sampleSize: count,
  graded: z.boolean(),
  window: z.strictObject({ byStatus: counts, exported: count }),
  arms: z.array(
    z.strictObject({
      arm: z.string(),
      sources: z.array(z.union([TruthSourceSchema, PageSourceSchema])),
    }),
  ),
  parquet: z.strictObject({
    compacted: count,
    upToDate: count,
    deferred: count,
    failed: count,
    stale: count,
    skippedLines: count,
  }),
  absentTables: z.array(z.string()),
});

type SourceIn = {
  readonly arm: string;
  readonly source: string;
  readonly counts: Readonly<Record<string, number>>;
};

export type SourcePairs = SourceIn &
  (
    | { readonly pairs: readonly Pair[] }
    /** Rule v2's vanish source, with the shuffles its rule names. */
    | { readonly pages: readonly PagePair[]; readonly shuffle: ShuffleRule }
  );

type GradeRule = {
  readonly bar: number;
  readonly worst: number;
  /** Absent = rule v1: no grade is held against its shuffles. */
  readonly shuffle?: ShuffleRule;
};

const gradeSource = (input: SourcePairs, { bar, worst, shuffle }: GradeRule): SourceGrade => {
  const { source, counts: tally } = input;
  if ('pages' in input) {
    const grade = (pages: readonly PagePair[]): PageGrade => pageGradeOf(pages, bar, input.shuffle);
    return {
      source,
      truth: 'vanish-rate',
      pairs: input.pages.length,
      counts: tally,
      pooled: grade(input.pages),
      categories: byCategory(input.pages, grade),
      worst: worstPages(input.pages, worst),
    };
  }
  return {
    source,
    pairs: input.pairs.length,
    counts: tally,
    pooled: gradeOf(input.pairs, bar, shuffle),
    categories: categoryGrades(input.pairs, bar, shuffle),
    worst: worstOf(input.pairs, worst),
  };
};

/** D-S18-8: only the rule file's sources are graded, in its order. */
const armsOf = (
  sources: readonly SourcePairs[],
  rule: GradeRule & { readonly ruleSources: readonly string[] },
): readonly ArmGrade[] => {
  const rank = (source: string): number => rule.ruleSources.indexOf(source);
  const names = [...new Set(sources.map((s) => s.arm))].toSorted(compareArms);
  return names.map((arm) => ({
    arm,
    sources: sources
      .filter((s) => s.arm === arm)
      .toSorted((a, b) => rank(a.source) - rank(b.source))
      .map((s) => gradeSource(s, rule)),
  }));
};

/** R26: the pooled grades only: each category is one more chance for noise to pass R33. */
const decided = (arms: readonly ArmGrade[]): boolean =>
  arms.some((a) => a.sources.some((s) => s.pooled.decided));

/** The report of one run: one arm per name, the rule file's sources only, in its order, `graded` when any pooled grade is decided. */
export const buildReport = (
  input: GradeRule & {
    /** Absent = `poe2`. */
    readonly game?: Game;
    readonly league: string;
    readonly at: number;
    readonly rule: { readonly file: string; readonly sha256: string };
    readonly sources: readonly SourcePairs[];
    readonly window: GradeWindow;
    readonly parquet: ParquetCounts;
    readonly absentTables: readonly string[];
    /** The rule file's `sources`: what is graded and in which order. */
    readonly ruleSources: readonly string[];
  },
): GradeReport => {
  const sources = input.sources.filter((s) => input.ruleSources.includes(s.source));
  const arms = armsOf(sources, input);
  return {
    v: 1,
    game: input.game ?? 'poe2',
    league: input.league,
    at: new Date(input.at).toISOString(),
    rule: input.rule,
    sampleSize: arms.flatMap((a) => a.sources).reduce((sum, s) => sum + s.pairs, 0),
    graded: decided(arms),
    window: input.window,
    arms,
    parquet: input.parquet,
    absentTables: input.absentTables,
  };
};

const pad = (n: number): string => String(n).padStart(2, '0');

/** `YYYYMMDDTHHmmssZ-<first 8 hex of the run id>` of the run's start, UTC (R26). */
export const runStamp = (atMs: number, runId: string): string => {
  const d = new Date(atMs);
  const day = `${String(d.getUTCFullYear())}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
  const time = `${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
  return `${day}T${time}Z-${runId.slice(0, 8)}`;
};
