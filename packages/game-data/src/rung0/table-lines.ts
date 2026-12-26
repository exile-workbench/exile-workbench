// The items-table lines holding one member, each parsed by its schema, a known bad line skipped and logged: readTableLines, and the known keys no line yields any more: staleKnownKeys.
import { parseJson, type Result } from '@exile-workbench/contracts';
import type { z } from 'zod';

type TableRead<T> = {
  readonly member: string;
  readonly schema: z.ZodType<T>;
  readonly name: string;
  /** The record kind the log line names (`trade-tag`, `unique`). */
  readonly kind: string;
  /** The stable key of a bad line, null when it has none. */
  readonly keyOf: (line: string) => string | null;
  /** The keys of the bad lines the pinned table is known to hold; any other bad line refuses the table. */
  readonly known: readonly string[];
};

/**
 * Every line holding `member`, parsed, in table order. A bad line whose key is known is skipped, the skips logged
 * once with their count and keys; any other bad line, or a table with no good line, refuses naming the line.
 */
export const readTableLines = <T>(
  itemsNdjson: string,
  { member, schema, name, kind, keyOf, known }: TableRead<T>,
  log: (line: string) => void,
): Result<readonly T[], string> => {
  const records: T[] = [];
  const skipped: string[] = [];
  let firstBad: string | null = null;
  for (const [index, line] of itemsNdjson.split('\n').entries()) {
    if (!line.includes(member)) {
      continue;
    }
    const parsed = parseJson(line, schema, name);
    if (parsed.ok) {
      records.push(parsed.value);
      continue;
    }
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    const refusal = `items.ndjson line ${String(index + 1)}: ${issues}`;
    const key = keyOf(line);
    if (key === null || !known.includes(key)) {
      return { ok: false, error: refusal };
    }
    firstBad ??= refusal;
    skipped.push(`${key} (line ${String(index + 1)})`);
  }
  if (records.length === 0 && firstBad !== null) {
    return { ok: false, error: firstBad };
  }
  if (skipped.length > 0) {
    log(
      `game data: items.ndjson: ${String(skipped.length)} known ${kind} record(s) skipped: ${skipped.join(', ')}`,
    );
  }
  return { ok: true, value: records };
};

type KnownKeysCheck = Pick<TableRead<unknown>, 'member' | 'keyOf' | 'known'>;

/** The keys of `known` that no line holding `member` yields through `keyOf`, in list order: stale entries of the list. */
export const staleKnownKeys = (
  itemsNdjson: string,
  { member, keyOf, known }: KnownKeysCheck,
): string[] => {
  const present = new Set(
    itemsNdjson
      .split('\n')
      .filter((line) => line.includes(member))
      .map(keyOf),
  );
  return known.filter((key) => !present.has(key));
};
