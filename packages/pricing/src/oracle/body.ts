// S13 R28, R31: the count oracle's stripped trade id and its count body (`Ladder/Suggest/CountOracle.cs:70-144`).
import type { Trade2SearchBody } from '@exile-workbench/contracts';

type StatGroup = Readonly<Record<string, unknown>>;

/** R28: `{div_by_100}explicit.stat_N` is `explicit.stat_N` on the wire. */
export const strippedTradeId = (id: string): string =>
  id.startsWith('{') ? id.slice(id.indexOf('}') + 1) : id;

type CountOracleBody = {
  readonly body: Trade2SearchBody;
  /** The walk's memo key (R32). */
  readonly text: string;
  /** The ids of the filters moved into the count group, in their order. */
  readonly fill: readonly string[];
};

export const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A filter the fill takes: enabled, its id in the fill. */
const isFillFilter = (entry: unknown, fill: ReadonlySet<string>): entry is StatGroup =>
  isRecord(entry) &&
  entry['disabled'] !== true &&
  typeof entry['id'] === 'string' &&
  fill.has(entry['id']);

/**
 * R31: the request with its leading `and` group's fill filters folded into one `count` group at `min: F - 1`, after
 * what remains of the `and` group; every later group unchanged. Null under two fill filters or with no leading `and`.
 */
export const countOracleBody = (
  request: Trade2SearchBody,
  fill: ReadonlySet<string>,
): CountOracleBody | null => {
  const groups = request.query.stats ?? [];
  const [and, ...rest] = groups;
  if (and?.['type'] !== 'and') {
    return null;
  }
  const filters: readonly unknown[] = Array.isArray(and['filters']) ? and['filters'] : [];
  const moved = filters.filter((entry) => isFillFilter(entry, fill));
  if (moved.length < 2) {
    return null;
  }
  const core = filters.filter((entry) => !isFillFilter(entry, fill));
  const count: StatGroup = { type: 'count', filters: moved, value: { min: moved.length - 1 } };
  const stats = [...(core.length > 0 ? [{ ...and, filters: core }] : []), count, ...rest];
  // A deep copy, as the old `JSON.parse(JSON.stringify(request))`: the walk goes on from the caller's request.
  const body = structuredClone({ ...request, query: { ...request.query, stats } });
  return {
    body,
    text: JSON.stringify(body),
    fill: moved.map((entry) => String(entry['id'])),
  };
};
