// S34 R12, R13: the replay key of a search body (its canonical text and sha256) and the near key (its shape hash).
import { createHash } from 'node:crypto';

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** GGG's weighted-sum stat group (`weight`, its v2 `weight2`): `{ type, value: { min }, filters: [{ id, value: { weight } }] }`. */
export const isWeightGroup = (value: unknown): value is Readonly<Record<string, unknown>> =>
  isObject(value) &&
  (value['type'] === 'weight' || value['type'] === 'weight2') &&
  Array.isArray(value['filters']);

// Ordinal key order (UTF-16 code units, the old service's StringComparer.Ordinal); `shape` empties each group's filters.
type Mode = 'as-is' | 'shape';

const write = (value: unknown, mode: Mode): string => {
  if (Array.isArray(value)) {
    return `[${value.map((v) => write(v, mode)).join(',')}]`;
  }
  if (isObject(value)) {
    const emptied = mode === 'shape' && isWeightGroup(value);
    const members = Object.keys(value)
      .sort((a, b) => (a < b ? -1 : Number(a > b)))
      .map((key) => {
        const member = emptied && key === 'filters' ? [] : value[key];
        return `${JSON.stringify(key)}:${write(member, mode)}`;
      });
    return `{${members.join(',')}}`;
  }
  return JSON.stringify(value);
};

/** Keys in ordinal order, no whitespace, strings escaped JSON's one way, numbers as JavaScript writes them. */
export const canonicalOf = (query: unknown): string => write(query, 'as-is');

/** Lower-hex sha256 of the UTF-8 text: a cache key, not a secret. */
export const hashOf = (text: string): string =>
  createHash('sha256').update(text, 'utf8').digest('hex');

const hasWeightGroup = (value: unknown): boolean => {
  if (Array.isArray(value)) {
    return value.some(hasWeightGroup);
  }
  return isObject(value) && (isWeightGroup(value) || Object.values(value).some(hasWeightGroup));
};

/** R13: the hash of the body with every weighted-sum group's filters emptied; null without such a group. */
export const shapeHashOf = (query: unknown): string | null =>
  hasWeightGroup(query) ? hashOf(write(query, 'shape')) : null;
