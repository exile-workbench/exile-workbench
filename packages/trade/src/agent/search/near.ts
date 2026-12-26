// S34 R13 (FR-7): two bodies of one shape ask one question when their weighted-sum groups differ by a few marginal ids
// carrying at most 2 % of the group's weight and every shared weight moved less than 1 %.
import { isWeightGroup } from './canonical.ts';

/** PoB cuts its weighted list at the trade site's complexity budget; the cut moves by a band of marginal ids. */
export const MAX_NEAR_ID_DIFFERENCE = 4;
/** A rebuild moves weights in the third decimal. */
export const NEAR_WEIGHT_TOLERANCE = 0.01;
/**
 * R13 amended 19.12.2026: the ids PoB's cut moves are the light tail of the list; an id carrying more of the group's
 * weight sum than this can move the result set or its order, so its drop or add is a new question.
 */
export const NEAR_DIFFERING_WEIGHT_SHARE = 0.02;

type Weights = ReadonlyMap<string, number>;

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// A filter is exactly `{ id, value: { weight } }`; anything more (a `disabled` flag, a min or max) is not comparable.
const weightOf = (filter: unknown): { readonly id: string; readonly weight: number } | null => {
  if (!isObject(filter) || Object.keys(filter).length !== 2) {
    return null;
  }
  const { id, value } = filter;
  if (typeof id !== 'string' || !isObject(value) || Object.keys(value).length !== 1) {
    return null;
  }
  const { weight } = value;
  return typeof weight === 'number' ? { id, weight } : null;
};

const groupOf = (filters: readonly unknown[]): Weights | null => {
  const weights = new Map<string, number>();
  for (const filter of filters) {
    const read = weightOf(filter);
    if (read === null || weights.has(read.id)) {
      return null;
    }
    weights.set(read.id, read.weight);
  }
  return weights;
};

/** Every weighted-sum group in document order; null when one cannot be read. */
const groupsOf = (value: unknown, into: Weights[]): boolean => {
  if (isWeightGroup(value)) {
    const filters: unknown = value['filters'];
    const group = Array.isArray(filters) ? groupOf(filters) : null;
    if (group === null) {
      return false;
    }
    into.push(group);
    return true;
  }
  if (Array.isArray(value)) {
    return value.every((v) => groupsOf(v, into));
  }
  return isObject(value) ? Object.values(value).every((v) => groupsOf(v, into)) : true;
};

const readGroups = (query: unknown): readonly Weights[] | null => {
  const groups: Weights[] = [];
  return groupsOf(query, groups) ? groups : null;
};

type Tally = { readonly differing: number; readonly shared: number };

const withinTolerance = (a: number, b: number): boolean =>
  Math.abs(a - b) <= NEAR_WEIGHT_TOLERANCE * Math.max(Math.abs(a), Math.abs(b));

const massOf = (group: Weights, keep: (id: string) => boolean): number =>
  [...group].reduce((sum, [id, weight]) => (keep(id) ? sum + Math.abs(weight) : sum), 0);

/**
 * One group pair's differing and shared ids; null when a shared weight moved past the tolerance, or when the ids only one
 * side holds (dropped plus added) carry more than 2 % of the larger side's weight sum, or the group weighs nothing.
 */
const tallyGroup = (a: Weights, b: Weights): Tally | null => {
  const shared = [...a.keys()].filter((id) => b.has(id));
  const moved = shared.some((id) => !withinTolerance(a.get(id) ?? 0, b.get(id) ?? 0));
  const larger = Math.max(
    massOf(a, () => true),
    massOf(b, () => true),
  );
  const differingMass = massOf(a, (id) => !b.has(id)) + massOf(b, (id) => !a.has(id));
  if (
    moved ||
    !Number.isFinite(larger) ||
    larger <= 0 ||
    differingMass > NEAR_DIFFERING_WEIGHT_SHARE * larger
  ) {
    return null;
  }
  return { differing: a.size + b.size - 2 * shared.length, shared: shared.length };
};

/**
 * Whether two bodies of one shape hash ask one question: their groups differ by at most 4 ids in all, share more ids
 * than they differ by, the differing ids of each group carry at most 2 % of its larger weight sum, and every shared
 * id's weights are within 1 % of the larger.
 */
export const isNear = (a: unknown, b: unknown): boolean => {
  const groupsA = readGroups(a);
  const groupsB = readGroups(b);
  if (
    groupsA === null ||
    groupsB === null ||
    groupsA.length === 0 ||
    groupsA.length !== groupsB.length
  ) {
    return false;
  }
  const tallies = groupsA.map((group, i) => {
    const other = groupsB[i];
    return other === undefined ? null : tallyGroup(group, other);
  });
  if (tallies.some((t) => t === null)) {
    return false;
  }
  const total = tallies.reduce<Tally>(
    (sum, t) => ({
      differing: sum.differing + (t?.differing ?? 0),
      shared: sum.shared + (t?.shared ?? 0),
    }),
    { differing: 0, shared: 0 },
  );
  return total.differing <= MAX_NEAR_ID_DIFFERENCE && total.differing < total.shared;
};
