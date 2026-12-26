// The PoE1 stash snapshot check of the verification (S36 R11): each old snapshot the Hub showed against what state-poe1.db holds at its (league, taken_at_ms), read snapshot by snapshot alongside the old item rows.
import {
  isSet,
  isShownItem,
  mapStashItem,
  type ExportPgStore,
  type OldRow,
} from '@exile-workbench/store';
import type { PlannedTable } from '../map/catalog.ts';
import type { JsonValue } from '../map/encode.ts';
import type { PgPort } from '../pg/port.ts';
import { PAGE_ROWS } from '../pg/sql.ts';
import { createItemCursor } from '../run/export-stash.ts';

type Deps = {
  readonly pg: PgPort;
  readonly store: ExportPgStore;
  readonly plan: readonly PlannedTable[];
  readonly yieldMacrotask: () => Promise<void>;
};

type Verdict = {
  readonly target: string;
  readonly state: 'ok' | 'differs';
  readonly detail: string;
};

type Old = {
  readonly id: number;
  readonly league: string;
  readonly takenAtMs: number;
  readonly closedMs: number;
};

/** Old snapshots whose store state one read answers, as the store's presentKeys reads 500 keys at a time. */
const KEYS_PER_READ = 500;

/** How one old snapshot stands in the store. */
type Standing = 'ok' | 'pruned' | 'held' | 'missing' | 'doubled' | 'differs';

const present = (deps: Deps, table: string): PlannedTable | undefined =>
  deps.plan.find((p) => p.table === table && p.state === 'present');

/** R8's visible snapshots: closed and not hidden, in id order. */
const visibleOf = async (deps: Deps, t: PlannedTable): Promise<readonly Old[]> => {
  const out: Old[] = [];
  let after: readonly JsonValue[] | null = null;
  for (;;) {
    const page = await deps.pg.page(t, after, PAGE_ROWS);
    const last = page.at(-1);
    if (last === undefined) {
      return out;
    }
    for (const { row } of page) {
      const { id, league, taken_at_ms: takenAtMs, closed_ms: closedMs } = row;
      if (
        typeof id === 'number' &&
        typeof league === 'string' &&
        typeof takenAtMs === 'number' &&
        typeof closedMs === 'number' &&
        !isSet(row['hidden_at_ms'])
      ) {
        out.push({ id, league, takenAtMs, closedMs });
      }
    }
    await deps.yieldMacrotask();
    after = last.key;
  }
};

/** The old rows the Hub counted and S36 R8 imports, by the import's own rules. */
const expectedOf = (items: readonly OldRow[], id: number): ReadonlySet<string> =>
  new Set(
    items
      .filter((i) => i['snapshot_id'] === id && isShownItem(i))
      .map(mapStashItem)
      .filter((i) => i !== null)
      .map((i) => JSON.stringify([i.tabId, i.itemId])),
  );

/**
 * R11: exactly the expected items; or a prune mark and none outside them (the prune job, or a stopped tick, took
 * some); or, at a closed_at_ms other than the old closed_ms the import copies, the walk stash-watch-poe1 wrote at that
 * key before the export (kept, R8). Items sharing none with the old ones at the old closed_ms are a mis-keyed import.
 */
const standingOf = (
  state: {
    readonly rows: number;
    readonly closedAtMs: number | null;
    readonly pruned: boolean;
    readonly items: ReadonlySet<string>;
  },
  old: { readonly expected: ReadonlySet<string>; readonly closedMs: number },
): Standing => {
  const { expected } = old;
  if (state.rows === 0) {
    return 'missing';
  }
  if (state.rows > 1) {
    return 'doubled';
  }
  const have = [...state.items];
  const inside = have.filter((key) => expected.has(key)).length;
  if (inside === have.length && have.length === expected.size) {
    return 'ok';
  }
  if (state.pruned && inside === have.length) {
    return 'pruned';
  }
  return state.closedAtMs !== old.closedMs && have.length > 0 && inside === 0 ? 'held' : 'differs';
};

/** One batch of old snapshots against one store read; a failed read stands every one of them differs. */
const standingsOf = async (
  deps: Deps,
  batch: readonly Old[],
  itemsUpTo: (maxId: number) => Promise<readonly OldRow[]>,
): Promise<readonly (readonly [Old, Standing])[]> => {
  const states = deps.store.stashSnapshotsAt(batch.map((old) => [old.league, old.takenAtMs]));
  const out: (readonly [Old, Standing])[] = [];
  for (const old of batch) {
    const state = states.ok
      ? states.value.get(JSON.stringify([old.league, old.takenAtMs]))
      : undefined;
    const expected = expectedOf(await itemsUpTo(old.id), old.id);
    out.push([
      old,
      state === undefined ? 'differs' : standingOf(state, { expected, closedMs: old.closedMs }),
    ]);
  }
  return out;
};

/** R11: every visible old snapshot stands ok, pruned or held; the detail counts each standing. */
export const stashSnapshotsVerdict = async (deps: Deps): Promise<Verdict> => {
  const snapshots = present(deps, 'stash_snapshots');
  if (snapshots === undefined) {
    return { target: 'stash_snapshots', state: 'ok', detail: 'absent' };
  }
  const items = present(deps, 'stash_snapshot_items');
  const itemsUpTo = createItemCursor(
    items === undefined ? null : async (after, limit) => deps.pg.page(items, after, limit),
  );
  const counts = new Map<Standing, number>();
  const bad: string[] = [];
  const visible = await visibleOf(deps, snapshots);
  for (let at = 0; at < visible.length; at += KEYS_PER_READ) {
    for (const [old, standing] of await standingsOf(
      deps,
      visible.slice(at, at + KEYS_PER_READ),
      itemsUpTo,
    )) {
      counts.set(standing, (counts.get(standing) ?? 0) + 1);
      if (standing === 'missing' || standing === 'doubled' || standing === 'differs') {
        bad.push(`${String(old.id)} ${standing}`);
      }
    }
    await deps.yieldMacrotask();
  }
  const detail = [...counts].map(([standing, n]) => `${standing} ${String(n)}`).join(', ');
  return {
    target: 'stash_snapshots',
    state: bad.length === 0 ? 'ok' : 'differs',
    detail: bad.length === 0 ? detail : `${detail}; ${bad.slice(0, 20).join(', ')}`,
  };
};
