// The table statistics of the verification (S11 R18): count, min and max time and the sha256 of the sorted key texts, the newest line per key.
import { createHash } from 'node:crypto';
import type { JsonValue } from '../map/encode.ts';

export type TableStats = {
  readonly count: number;
  readonly minTime: JsonValue | null;
  readonly maxTime: JsonValue | null;
  readonly keysSha256: string;
};

export type KeyedRow = {
  readonly key: readonly JsonValue[];
  readonly time: JsonValue | null;
  readonly exportedAt: number;
  /** Position in the stream (file then offset): the later line of one exportedAt wins. */
  readonly order: number;
};

/** R18: a key's text is `JSON.stringify` of its R5 values as an array. */
export const keyText = (key: readonly JsonValue[]): string => JSON.stringify(key);

/** R18: a stream line's key, its row's key columns in map order, a missing one null (the PG adapter's rule, `pg/client.ts`). */
export const keyOf = (
  key: readonly string[],
  row: Readonly<Record<string, JsonValue>>,
): readonly JsonValue[] => key.map((column) => row[column] ?? null);

const bytesCompare = (a: string, b: string): number =>
  Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));

/** Numbers by value, strings by UTF-8 bytes, a number before a string. */
const timeCompare = (a: JsonValue, b: JsonValue): number => {
  if (typeof a === 'number' && typeof b === 'number') {
    return a - b;
  }
  if (typeof a === 'number') {
    return -1;
  }
  if (typeof b === 'number') {
    return 1;
  }
  return bytesCompare(JSON.stringify(a), JSON.stringify(b));
};

type Placed = Pick<KeyedRow, 'exportedAt' | 'order'>;

/** R18's order: the later exportedAt, then the later stream position. */
export const newer = (a: Placed, b: Placed): boolean =>
  a.exportedAt !== b.exportedAt ? a.exportedAt > b.exportedAt : a.order > b.order;

/** One entry per key text, the largest (exportedAt, order) winning; an empty set hashes the empty string. */
export const statsOf = (rows: Iterable<KeyedRow>): TableStats => {
  const byKey = new Map<string, KeyedRow>();
  for (const row of rows) {
    const text = keyText(row.key);
    const held = byKey.get(text);
    if (held === undefined || newer(row, held)) {
      byKey.set(text, row);
    }
  }
  let minTime: JsonValue | null = null;
  let maxTime: JsonValue | null = null;
  for (const { time } of byKey.values()) {
    if (time !== null) {
      minTime = minTime === null || timeCompare(time, minTime) < 0 ? time : minTime;
      maxTime = maxTime === null || timeCompare(time, maxTime) > 0 ? time : maxTime;
    }
  }
  const keys = [...byKey.keys()].toSorted(bytesCompare);
  return {
    count: byKey.size,
    minTime,
    maxTime,
    keysSha256: createHash('sha256').update(keys.join('\n'), 'utf8').digest('hex'),
  };
};
