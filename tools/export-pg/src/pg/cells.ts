// The one reader of a numeric cell the driver hands (int8 as text, a fake as a number), for the census and the stash reads.
import type { JsonValue } from '../map/encode.ts';

/** A count or an epoch-ms time: a number while it is a safe integer, its decimal text past that (R5). */
export const numberOf = (value: unknown): JsonValue => {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) ? value : value.toString();
  }
  if (typeof value === 'string') {
    const n = Number(value);
    return Number.isSafeInteger(n) ? n : value;
  }
  return null;
};

/** A cell as a number, or null when it is absent, not numeric or past a safe integer. */
export const safeNumberOf = (value: unknown): number | null => {
  const n = numberOf(value);
  return typeof n === 'number' ? n : null;
};
