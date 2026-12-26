// The PoE1 stash reads of the export (S36 R8): the run's one retention judgement over the held and the old visible snapshots, and the item rows read alongside the snapshot pages.
import { LeagueIdSchema, type Result } from '@exile-workbench/contracts';
import {
  expiredIds,
  judgedAt,
  type HeldSnapshot,
  type ImportPage,
  type OldRow,
} from '@exile-workbench/store';
import type { PlannedTable } from '../map/catalog.ts';
import type { JsonValue } from '../map/encode.ts';
import { STASH_PAGE_SNAPSHOTS } from '../map/tables.ts';
import { safeNumberOf } from '../pg/cells.ts';
import type { PgPort, PgRow } from '../pg/port.ts';
import { PAGE_ROWS } from '../pg/sql.ts';

/** A stash_snapshots page's item rows, the run's expired set and its wall-clock reading (the import op's `stash`). */
export type StashPart = NonNullable<ImportPage['stash']>;

type StashStop = { readonly stopped: 'archive' | 'aborted'; readonly detail: string };

type StashIo = {
  readonly pg: PgPort;
  readonly plan: readonly PlannedTable[];
  readonly t: PlannedTable;
  readonly poe1: Poe1Run;
  readonly signal: AbortSignal;
  readonly yieldMacrotask: () => Promise<void>;
  readonly noteRead: (rows: number) => void;
  /** The page's images, lines and one op; `refused` ends the table. */
  readonly write: (rows: readonly PgRow[], stash: StashPart) => Promise<'ok' | 'refused'>;
};

/** A PoE1 run's wall-clock reading (S11 R25) and the store's held snapshots. */
export type Poe1Run = {
  readonly startedAt: number;
  readonly heldSnapshots: () => Result<readonly HeldSnapshot[], { readonly detail: string }>;
};

/** Every old snapshot's header and whether it holds an item the Hub showed (excluded_at NULL, not the manual tab). */
export const STASH_HEADERS_SQL =
  "SELECT s.id, s.league, s.taken_at_ms, s.complete, s.closed_ms, s.hidden_at_ms, EXISTS (SELECT 1 FROM stash_snapshot_items AS i WHERE i.snapshot_id = s.id AND i.excluded_at IS NULL AND i.tab_id <> 'manual') AS has_items FROM stash_snapshots AS s ORDER BY s.id";

type Header = Readonly<Record<string, unknown>>;

/** An old snapshot the judgement weighs: closed, not hidden, holding a shown item, its key not held. */
const judgedOf = (header: Header, heldKeys: ReadonlySet<string>): HeldSnapshot | null => {
  const id = safeNumberOf(header['id']);
  const takenAtMs = safeNumberOf(header['taken_at_ms']);
  const league = LeagueIdSchema.safeParse(header['league']);
  const visible =
    safeNumberOf(header['closed_ms']) !== null && safeNumberOf(header['hidden_at_ms']) === null;
  if (id === null || takenAtMs === null || !league.success || !visible) {
    return null;
  }
  if (header['has_items'] !== true || heldKeys.has(JSON.stringify([league.data, takenAtMs]))) {
    return null;
  }
  return {
    id: -id,
    league: league.data,
    takenAtMs,
    complete: header['complete'] === true,
    pruning: false,
  };
};

/**
 * R8, D-S36-7: judged once per run, before the first stash page: the store's held snapshots plus every old one the
 * Hub showed, as `-<old id>`. The answer is the `-<old id>` of each old snapshot whose items go.
 */
const expiredOf = async (
  pg: Pick<PgPort, 'select'>,
  poe1: Poe1Run,
): Promise<Result<ReadonlySet<number>, string>> => {
  const held = poe1.heldSnapshots();
  if (!held.ok) {
    return { ok: false, error: held.error.detail };
  }
  const heldKeys = new Set(held.value.map((s) => JSON.stringify([s.league, s.takenAtMs])));
  const judged: HeldSnapshot[] = [...held.value];
  for (const header of await pg.select(STASH_HEADERS_SQL)) {
    const old = judgedOf(header, heldKeys);
    if (old !== null) {
      judged.push(old);
    }
  }
  return {
    ok: true,
    value: new Set(expiredIds(judged, judgedAt(judged, poe1.startedAt)).filter((id) => id < 0)),
  };
};

const snapshotOf = (row: OldRow | undefined): number =>
  row === undefined
    ? Number.NEGATIVE_INFINITY
    : (safeNumberOf(row['snapshot_id']) ?? Number.NEGATIVE_INFINITY);

/** R8: the stash_snapshot_items rows in key order (snapshot_id first), handed out up to each page's last snapshot id. */
export const createItemCursor = (
  page: ((after: readonly JsonValue[] | null, limit: number) => Promise<readonly PgRow[]>) | null,
): ((maxId: number) => Promise<readonly OldRow[]>) => {
  const state: { after: readonly JsonValue[] | null; done: boolean; buffer: OldRow[] } = {
    after: null,
    done: page === null,
    buffer: [],
  };
  return async (maxId) => {
    while (page !== null && !state.done && snapshotOf(state.buffer.at(-1)) <= maxId) {
      const rows = await page(state.after, PAGE_ROWS);
      state.buffer.push(...rows.map((r) => r.row));
      state.after = rows.at(-1)?.key ?? state.after;
      state.done = rows.length < PAGE_ROWS;
    }
    const taken = state.buffer.filter((row) => snapshotOf(row) <= maxId);
    state.buffer = state.buffer.filter((row) => snapshotOf(row) > maxId);
    return taken;
  };
};

/** R8: 20 snapshots a page, each page with its item rows, under the run's one judgement made before the first page. */
export const stashPages = async (io: StashIo): Promise<Result<void, StashStop>> => {
  const expired = await expiredOf(io.pg, io.poe1);
  if (!expired.ok) {
    return { ok: false, error: { stopped: 'archive', detail: `${io.t.table}: ${expired.error}` } };
  }
  const items = io.plan.find((p) => p.table === 'stash_snapshot_items' && p.state === 'present');
  const itemsUpTo = createItemCursor(
    items === undefined ? null : async (after, limit) => io.pg.page(items, after, limit),
  );
  let after: readonly JsonValue[] | null = null;
  for (;;) {
    if (io.signal.aborted) {
      return { ok: false, error: { stopped: 'aborted', detail: `${io.t.table}: aborted` } };
    }
    const rows = await io.pg.page(io.t, after, STASH_PAGE_SNAPSHOTS);
    const last = rows.at(-1);
    if (
      last === undefined ||
      (await pageOf(io, rows, { itemsUpTo, expired: expired.value })) === 'refused'
    ) {
      return { ok: true, value: undefined };
    }
    await io.yieldMacrotask();
    after = last.key;
  }
};

const pageOf = async (
  io: StashIo,
  rows: readonly PgRow[],
  at: {
    readonly itemsUpTo: (maxId: number) => Promise<readonly OldRow[]>;
    readonly expired: ReadonlySet<number>;
  },
): Promise<'ok' | 'refused'> => {
  io.noteRead(rows.length);
  const lastId = safeNumberOf(rows.at(-1)?.row['id']) ?? Number.POSITIVE_INFINITY;
  const items = await at.itemsUpTo(lastId);
  return io.write(rows, { items, expired: at.expired, startedAt: io.poe1.startedAt });
};
