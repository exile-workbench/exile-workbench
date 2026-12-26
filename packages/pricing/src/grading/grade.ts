// The grade math (S18 R24, R25, R33, R34): ln-error buckets, pooled and per-category grades, the worst pairs and the arm names and order.
import { beatsChance, chanceOf, shuffledOf, type Chance, type ShuffleRule } from './chance.ts';

/** What pairs of one score share. */
export type Pooled = {
  readonly arm: string;
  /** The id of the truth rule that made the pair; absent = truth-rule-v1, as every pair made before rule v2 (R34). */
  readonly rule?: string;
};

/** One graded pair: a check's band low against a truth, both in chaos. */
export type Pair = Pooled & {
  readonly source: string;
  readonly checkId: number;
  readonly category: string | null;
  readonly item: string;
  readonly low: number;
  readonly truth: number;
};

/** The five ln 2 buckets of R24, in report order. */
type Bucket = 'under >4x' | 'under 2-4x' | 'within 2x' | 'over 2-4x' | 'over >4x';

export type Grade =
  | { readonly n: number; readonly decided: false; readonly chance?: Chance }
  | {
      readonly n: number;
      readonly decided: true;
      readonly median: number;
      readonly within2x: number;
      readonly under2x: number;
      readonly over2x: number;
      readonly buckets: Readonly<Record<Bucket, number>>;
      /** R33: the share within 2x beside the same share over shuffled truths; absent under rule v1. */
      readonly chance?: Chance;
    };

export type CategoryGrade = Grade & { readonly category: string };

/** The check a `worst` row names. */
export type CheckHead = {
  readonly checkId: number;
  readonly category: string | null;
  readonly item: string;
  readonly low: number;
};

export type WorstRow = CheckHead & {
  readonly truth: number;
  readonly ratio: number;
};

const LN2 = Math.LN2;
const NO_CATEGORY = '(no category)';

/** The old audit's bounds (`audit:209-216`): an lnErr of exactly ln 2 is over 2-4x. */
const bucketOf = (lnErr: number): Bucket => {
  if (lnErr <= -2 * LN2) {
    return 'under >4x';
  }
  if (lnErr <= -LN2) {
    return 'under 2-4x';
  }
  if (lnErr < LN2) {
    return 'within 2x';
  }
  return lnErr < 2 * LN2 ? 'over 2-4x' : 'over >4x';
};

const lnErrOf = (pair: Pair): number => Math.log(pair.low / pair.truth);

const median = (xs: readonly number[]): number => {
  const sorted = xs.toSorted((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? 0)
    : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
};

const share = (xs: readonly number[], keep: (x: number) => boolean): number =>
  xs.filter(keep).length / xs.length;

const RULE_V1 = 'truth-rule-v1';

/** Pairs of two arms (R25) or of two truth rules (R34) in one score are a bug. */
export const assertOnePool = (grader: string, pairs: readonly Pooled[]): void => {
  if (new Set(pairs.map((p) => p.arm)).size > 1) {
    throw new Error(`${grader}: pairs of two arms are never pooled (S18 R25)`);
  }
  if (new Set(pairs.map((p) => p.rule ?? RULE_V1)).size > 1) {
    throw new Error(`${grader}: pairs of two truth rules are never pooled (S18 R34)`);
  }
};

const within = (lnErr: number): boolean => Math.abs(lnErr) < LN2;

/** R33: the share within 2x, beside the same share when each low meets a truth of another pair drawn at random. */
const truthChance = (pairs: readonly Pair[], shuffle: ShuffleRule): Chance =>
  chanceOf(
    share(pairs.map(lnErrOf), within),
    (rng) => {
      const truths = shuffledOf(
        pairs.map((p) => p.truth),
        rng,
      );
      return share(
        pairs.map((p, i) => lnErrOf({ ...p, truth: truths[i] ?? p.truth })),
        within,
      );
    },
    shuffle,
  );

/** The grade of one arm's pairs: decided only from `bar` pairs and, with `shuffle`, only when its score beats chance. */
export const gradeOf = (pairs: readonly Pair[], bar: number, shuffle?: ShuffleRule): Grade => {
  assertOnePool('gradeOf', pairs);
  const n = pairs.length;
  if (n < bar || n === 0) {
    return { n, decided: false };
  }
  const chance = shuffle === undefined ? undefined : truthChance(pairs, shuffle);
  if (chance !== undefined && shuffle !== undefined && !beatsChance(chance, shuffle)) {
    return { n, decided: false, chance };
  }
  const errs = pairs.map(lnErrOf);
  const buckets: Record<Bucket, number> = {
    'under >4x': 0,
    'under 2-4x': 0,
    'within 2x': 0,
    'over 2-4x': 0,
    'over >4x': 0,
  };
  for (const e of errs) {
    buckets[bucketOf(e)] += 1;
  }
  return {
    n,
    decided: true,
    median: Math.exp(median(errs)),
    within2x: share(errs, within),
    under2x: share(errs, (e) => e <= -LN2),
    over2x: share(errs, (e) => e >= LN2),
    buckets,
    ...(chance === undefined ? {} : { chance }),
  };
};

export const thenBy = (first: number, second: number): number => (first !== 0 ? first : second);

/** Ordinal order: category names are game strings, never the machine locale's. */
const byName = (a: string, b: string): number => {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
};

/** One grade per category, largest first, then by name. */
export const byCategory = <
  P extends { readonly category: string | null },
  G extends { readonly n: number },
>(
  pairs: readonly P[],
  grade: (group: readonly P[]) => G,
): readonly (G & { readonly category: string })[] => {
  const groups = new Map<string, P[]>();
  for (const pair of pairs) {
    const key = pair.category ?? NO_CATEGORY;
    groups.set(key, [...(groups.get(key) ?? []), pair]);
  }
  return [...groups]
    .map(([category, group]) => ({ ...grade(group), category }))
    .toSorted((a, b) => thenBy(b.n - a.n, byName(a.category, b.category)));
};

export const categoryGrades = (
  pairs: readonly Pair[],
  bar: number,
  shuffle?: ShuffleRule,
): readonly CategoryGrade[] => byCategory(pairs, (group) => gradeOf(group, bar, shuffle));

export const headOf = ({ checkId, category, item, low }: CheckHead): CheckHead => ({
  checkId,
  category,
  item,
  low,
});

/** Up to `n` pairs by |lnErr| descending, ties by check id. */
export const worstOf = (pairs: readonly Pair[], n: number): readonly WorstRow[] =>
  pairs
    .toSorted((a, b) => thenBy(Math.abs(lnErrOf(b)) - Math.abs(lnErrOf(a)), a.checkId - b.checkId))
    .slice(0, n)
    .map((p) => ({
      ...headOf(p),
      truth: p.truth,
      ratio: p.low / p.truth,
    }));

export const OLD_ARM = 'old-pricer';
const NULL_ARM = 'rules-v-null';

export const armOf = (rulesV: number | null | 'old'): string => {
  if (rulesV === 'old') {
    return OLD_ARM;
  }
  return rulesV === null ? NULL_ARM : `rules-v${String(rulesV)}`;
};

const armRank = (arm: string): number => {
  if (arm === OLD_ARM) {
    return -2;
  }
  if (arm === NULL_ARM) {
    return -1;
  }
  return Number(/^rules-v(\d+)$/.exec(arm)?.[1] ?? Number.MAX_SAFE_INTEGER);
};

/** R25: old-pricer, rules-v-null, then by version number. */
export const compareArms = (a: string, b: string): number => armRank(a) - armRank(b);
