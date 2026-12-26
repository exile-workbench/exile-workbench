// The start read (S8 R30, S17 R1, R25): the newest stored row of a league, its prices parsed once (v1 upgraded to v2), and the tick that sends nothing until a read succeeded.
import {
  NINJA_TYPES,
  NINJA_UNIQUE_TYPES,
  NinjaPriceTableSchema,
  parseJson,
  parseJsonText,
  type LeagueId,
  type NinjaPriceTable,
  type Result,
} from '@exile-workbench/contracts';
import type { NinjaPassRow, NinjaStore } from '@exile-workbench/store';

/** A stored row as the view reads it: `table` null when its `prices` is not a `NinjaPriceTable` v1 or v2 (R30, S17 R25). */
export type StoredPass = {
  readonly id: number;
  readonly firstDownloadMs: number;
  readonly table: NinjaPriceTable | null;
  /** S17 R1: the row's `types` and `missing` together name every type, so its pass asked them all. */
  readonly askedAll: boolean;
};

/** The newest row of the league, `null` with none; the error is the store's reason text. */
export type NewestRead = Result<StoredPass | null, string>;

type TickOutcome = 'changed' | 'unchanged' | 'yielded' | 'failed';

/** S17 R25: the `prices_v` values a row reads at. */
const READ_VERSIONS: readonly number[] = [1, 2] as const;

/** S17 R1: the names a JSON array column holds; an unreadable column holds none. */
const namesOf = (column: string): readonly unknown[] => {
  const parsed = parseJsonText(column);
  const value: unknown = parsed.ok ? parsed.value : null;
  return Array.isArray(value) ? value : [];
};

/** A fill asked no unique type, and a row from before a type was added never asked that one. */
const askedAll = (row: Pick<NinjaPassRow, 'types' | 'missing'>): boolean => {
  const asked = new Set([...namesOf(row.types), ...namesOf(row.missing)]);
  return NINJA_TYPES.every((type) => asked.has(type));
};

/** Whether the row's pass read a unique type: a fill asks none (S17 R1). */
export const hasUniques = (row: Pick<NinjaPassRow, 'types'>): boolean => {
  const read = new Set(namesOf(row.types));
  return NINJA_UNIQUE_TYPES.some((type) => read.has(type));
};

/** Parses a row's `prices` once: an unreadable row is kept as it is and only its table is `null`. */
export const storedPassOf = (row: NinjaPassRow): StoredPass => {
  const parsed = READ_VERSIONS.includes(row.prices_v)
    ? parseJson(row.prices, NinjaPriceTableSchema, 'NinjaPriceTable')
    : null;
  return {
    id: row.id,
    firstDownloadMs: row.first_download_ms,
    table: parsed?.ok === true ? parsed.value : null,
    askedAll: askedAll(row),
  };
};

export const readNewestPass = (store: Pick<NinjaStore, 'newest'>, league: LeagueId): NewestRead => {
  const read = store.newest(league, 1);
  if (!read.ok) {
    return { ok: false, error: read.error.detail };
  }
  const [newest] = read.value;
  return { ok: true, value: newest === undefined ? null : storedPassOf(newest) };
};

/**
 * The job's tick behind the store read (R30): while the league's newest row has not read, each tick retries the read once
 * and, failing, yields with nothing sent.
 */
export const guardTick =
  (deps: {
    readonly league: () => LeagueId | null;
    readonly ensureRead: (league: LeagueId) => boolean;
    readonly tick: (signal: AbortSignal) => Promise<TickOutcome>;
  }) =>
  async (signal: AbortSignal): Promise<TickOutcome> => {
    const league = deps.league();
    if (league !== null && !deps.ensureRead(league)) {
      return 'yielded';
    }
    return deps.tick(signal);
  };
