// The stash-prune PoE1 job and its tick (S29 R16): the expired items go in bounded batches, a pause after each.
import type { Result } from '@exile-workbench/contracts';
import type { StashStore } from '@exile-workbench/store';
import type { InProcessSpec, TickOutcome } from '@exile-workbench/workers';
import type { JobLog } from '../../job-log.ts';
import { expiredIds, judgedAt } from '@exile-workbench/store';

const INTERVAL_MS = 3_600_000;

/** One write transaction's rows: the daemon's loop waits for no longer than one batch. */
export const ITEMS_PER_BATCH = 500;
/** A real timer turn: the Hub's requests and a walk's writes go between two batches. */
const PAUSE_MS = 20;

export type PruneDeps = {
  readonly store: Pick<StashStore, 'heldSnapshots' | 'pruneItems'>;
  readonly clock: {
    readonly nowMs: () => number;
    /** The daemon clock's sleep: rejects once the signal aborts (TS-ASYNC-11). */
    readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  };
  readonly log: JobLog;
};

type Run = { readonly deps: PruneDeps; readonly signal: AbortSignal };
type Detail = { readonly detail: string };

/** The pause after a batch. A stop rejects it, and the caller's loop ends on the aborted signal; any other rejection is thrown. */
const paused = async ({ deps, signal }: Run): Promise<void> =>
  deps.clock.sleep(PAUSE_MS, signal).catch((error: unknown) => {
    if (!signal.aborted) {
      throw error;
    }
  });

/** How many items went, and whether some may be left: true until a batch came back short. */
type Pruned = { readonly items: number; readonly left: boolean };

/** One snapshot to its last item, fewer than all once the signal aborts. */
const pruneOne = async ({ deps, signal }: Run, id: number): Promise<Result<Pruned, Detail>> => {
  let items = 0;
  let left = true;
  while (left && !signal.aborted) {
    const batch = await deps.store.pruneItems(id, deps.clock.nowMs(), ITEMS_PER_BATCH);
    if (!batch.ok) {
      return batch;
    }
    items += batch.value;
    left = batch.value === ITEMS_PER_BATCH;
    await paused({ deps, signal });
  }
  return { ok: true, value: { items, left } };
};

const pruneAll = async (run: Run, ids: readonly number[]): Promise<Result<Pruned, Detail>> => {
  let items = 0;
  let left = false;
  for (const id of ids) {
    const pruned = await pruneOne(run, id);
    if (!pruned.ok) {
      return pruned;
    }
    items += pruned.value.items;
    left ||= pruned.value.left;
  }
  return { ok: true, value: { items, left } };
};

const failed = ({ deps }: Run, { detail }: Detail): TickOutcome => {
  deps.log.warn({ event: 'stash-prune.failed', detail });
  return 'failed';
};

const runOf = async (run: Run): Promise<TickOutcome> => {
  const held = run.deps.store.heldSnapshots();
  if (!held.ok) {
    return failed(run, held.error);
  }
  const ids = expiredIds(held.value, judgedAt(held.value, run.deps.clock.nowMs()));
  if (ids.length === 0) {
    return 'unchanged';
  }
  const pruned = await pruneAll(run, ids);
  if (!pruned.ok) {
    return failed(run, pruned.error);
  }
  const { items, left } = pruned.value;
  // A stop leaves the rest to the next run: a snapshot half deleted is marked, so it is never read as whole.
  if (left) {
    run.deps.log.info({ event: 'stash-prune.stopped', snapshots: ids.length, items });
    return 'yielded';
  }
  run.deps.log.info({ event: 'stash-prune.done', snapshots: ids.length, items });
  return 'changed';
};

export const pruneTick =
  (deps: PruneDeps) =>
  async (signal: AbortSignal): Promise<TickOutcome> =>
    runOf({ deps, signal });

/** Always enabled: the rule holds for what is stored, the watch on or off. It sends nothing. */
export const pruneJobSpec = (tick: InProcessSpec['tick']): InProcessSpec => ({
  kind: 'in-process',
  name: 'stash-prune-poe1',
  game: 'poe1',
  intervalMs: INTERVAL_MS,
  ceilingMs: INTERVAL_MS,
  jitter: 0.1,
  standDownMs: INTERVAL_MS,
  degradedAfterMs: 86_400_000,
  presence: { policy: 'pause-while-other-game', unknown: 'run' },
  enabled: () => true,
  tick,
});
