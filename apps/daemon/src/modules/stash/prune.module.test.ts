// @layer module. S29 R16, AC14: the prune tick over a real store: bounded batches, a second run a no-op, a stop mid-way resumed, a walk beside it.
import { LeagueIdSchema } from '@exile-workbench/contracts';
import type { StashItemRow } from '@exile-workbench/store';
import { createTestStore, type TestStore } from '@exile-workbench/store/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { migrationFolders } from '../../migration-folders.ts';
import { settleStore } from '../../store-drive.testing.ts';
import { ITEMS_PER_BATCH, pruneTick, type PruneDeps } from './prune.ts';

const DAY_MS = 86_400_000;
const NOW = new Date(2026, 10, 30, 12).getTime();
const LEAGUE = LeagueIdSchema.parse('Mercenaries');

const items = (count: number): readonly Omit<StashItemRow, 'tabId'>[] =>
  Array.from({ length: count }, (_, n) => ({
    itemId: `i${String(n)}`,
    typeLine: 'Chaos Orb',
    baseType: 'Chaos Orb',
    name: '',
    frameType: 5,
    stackSize: 1,
    ilvl: null,
    unitChaos: 1,
    matchKind: 'exact',
  }));

describe('stash prune', () => {
  const opened: TestStore[] = [];
  afterEach(async () => {
    await Promise.all(opened.splice(0).map(async (t) => t.store.close()));
  });

  const rigOf = () => {
    const test = createTestStore({ folders: migrationFolders(), now: NOW });
    opened.push(test);
    const { stash } = test.store;
    const logs: Readonly<Record<string, unknown>>[] = [];
    const sleeps: number[] = [];
    const log = (fields: Readonly<Record<string, unknown>>): void => {
      logs.push(fields);
    };
    const settle = async <T>(pending: Promise<T>): Promise<T> => settleStore(test.mono, pending);
    /** A closed walk of `count` items in one tab. */
    const walk = async (takenAtMs: number, count: number): Promise<number> => {
      const id = await settle(stash.openSnapshot(LEAGUE, takenAtMs));
      const snapshot = id.ok ? id.value : -1;
      await settle(stash.writeTabItems(snapshot, 'a', items(count)));
      await settle(
        stash.closeSnapshot(snapshot, {
          complete: true,
          totalChaos: count,
          divineChaos: 200,
          tabsWalked: 1,
          closedAtMs: takenAtMs + 1,
          passAtMs: takenAtMs,
        }),
      );
      return snapshot;
    };
    const left = (id: number): number => {
      const read = stash.items(id, null, 10_000);
      return read.ok ? read.value.length : -1;
    };
    const run = async (over: Partial<PruneDeps> = {}, signal = new AbortController().signal) =>
      settle(
        pruneTick({
          store: stash,
          clock: {
            nowMs: () => NOW,
            sleep: async (ms) => {
              sleeps.push(ms);
              return Promise.resolve();
            },
          },
          log: { info: log, warn: log },
          ...over,
        })(signal),
      );
    return { stash, logs, sleeps, settle, walk, left, run };
  };

  it('deletes the items of an older day but its last, keeps every header and total, and a second run is unchanged', async () => {
    const r = rigOf();
    const old = await r.walk(NOW - 10 * DAY_MS, 3);
    const last = await r.walk(NOW - 10 * DAY_MS + 60_000, 3);
    const young = await r.walk(NOW - DAY_MS, 3);
    const headers = r.stash.snapshots(LEAGUE, null, 10);
    expect(await r.run()).toBe('changed');
    expect([r.left(old), r.left(last), r.left(young)]).toEqual([0, 3, 3]);
    expect(r.stash.snapshots(LEAGUE, null, 10)).toEqual(headers);
    expect(r.logs).toEqual([{ event: 'stash-prune.done', snapshots: 1, items: 3 }]);
    expect(await r.run()).toBe('unchanged');
    expect(r.logs).toHaveLength(1);
  });

  it('the clock jumps 30 days forward with no new snapshot: nothing more is pruned', async () => {
    const r = rigOf();
    const day = [
      await r.walk(NOW - DAY_MS, 2),
      await r.walk(NOW - DAY_MS + 60_000, 2),
      await r.walk(NOW - DAY_MS + 120_000, 2),
    ];
    const jumped = { nowMs: () => NOW + 30 * DAY_MS, sleep: async () => Promise.resolve() };
    expect(await r.run({ clock: jumped })).toBe('unchanged');
    expect(day.map((id) => r.left(id))).toEqual([2, 2, 2]);
  });

  it('a snapshot larger than one batch goes in several, a pause between two', async () => {
    const r = rigOf();
    const old = await r.walk(NOW - 10 * DAY_MS, ITEMS_PER_BATCH + 1);
    await r.walk(NOW - 10 * DAY_MS + 60_000, 1);
    // Yesterday's walk: the 7 days count back from the newest snapshot (R16, amended 09.12.2026).
    await r.walk(NOW - DAY_MS, 1);
    expect(await r.run()).toBe('changed');
    expect(r.left(old)).toBe(0);
    expect(r.sleeps).toHaveLength(2);
    expect(r.logs).toEqual([
      { event: 'stash-prune.done', snapshots: 1, items: ITEMS_PER_BATCH + 1 },
    ]);
  });

  it('a stop between two batches leaves the snapshot marked, and the next run finishes it', async () => {
    const r = rigOf();
    const old = await r.walk(NOW - 10 * DAY_MS, ITEMS_PER_BATCH + 1);
    const last = await r.walk(NOW - 10 * DAY_MS + 60_000, 1);
    // Yesterday's walk: the 7 days count back from the newest snapshot (R16, amended 09.12.2026).
    await r.walk(NOW - DAY_MS, 1);
    const stop = new AbortController();
    const cut = {
      nowMs: () => NOW,
      sleep: async () => {
        stop.abort();
        return Promise.resolve();
      },
    };
    expect(await r.run({ clock: cut }, stop.signal)).toBe('yielded');
    expect([r.left(old), r.stash.itemsPruned(old)]).toEqual([1, { ok: true, value: true }]);
    expect(r.logs).toEqual([
      { event: 'stash-prune.stopped', snapshots: 1, items: ITEMS_PER_BATCH },
    ]);
    expect(await r.run()).toBe('changed');
    expect([r.left(old), r.left(last)]).toEqual([0, 1]);
  });

  it('a stop that rejects the pause ends the run yielded with the snapshot marked, never a thrown tick', async () => {
    const r = rigOf();
    const old = await r.walk(NOW - 10 * DAY_MS, ITEMS_PER_BATCH + 1);
    await r.walk(NOW - 10 * DAY_MS + 60_000, 1);
    // Yesterday's walk: the 7 days count back from the newest snapshot (R16, amended 09.12.2026).
    await r.walk(NOW - DAY_MS, 1);
    const stop = new AbortController();
    const seen: AbortSignal[] = [];
    const daemonLike = {
      nowMs: () => NOW,
      // As the daemon clock: the sleep takes the signal and rejects once it aborts.
      sleep: async (_ms: number, signal: AbortSignal) => {
        seen.push(signal);
        stop.abort();
        return Promise.reject(new Error('aborted'));
      },
    };
    expect(await r.run({ clock: daemonLike }, stop.signal)).toBe('yielded');
    expect(seen).toEqual([stop.signal]);
    expect([r.left(old), r.stash.itemsPruned(old)]).toEqual([1, { ok: true, value: true }]);
  });

  it('a stop in the pause after the last batch ends the run changed, its deletes logged', async () => {
    const r = rigOf();
    const old = await r.walk(NOW - 10 * DAY_MS, 3);
    await r.walk(NOW - 10 * DAY_MS + 60_000, 1);
    // Yesterday's walk: the 7 days count back from the newest snapshot (R16, amended 09.12.2026).
    await r.walk(NOW - DAY_MS, 1);
    const stop = new AbortController();
    const cut = {
      nowMs: () => NOW,
      sleep: async () => {
        stop.abort();
        return Promise.resolve();
      },
    };
    expect(await r.run({ clock: cut }, stop.signal)).toBe('changed');
    expect(r.left(old)).toBe(0);
    expect(r.logs).toEqual([{ event: 'stash-prune.done', snapshots: 1, items: 3 }]);
  });

  it('no batch asks for or deletes more than ITEMS_PER_BATCH, and a timer pause follows each', async () => {
    const r = rigOf();
    const old = await r.walk(NOW - 10 * DAY_MS, 2 * ITEMS_PER_BATCH + 3);
    await r.walk(NOW - 10 * DAY_MS + 60_000, 1);
    // Yesterday's walk: the 7 days count back from the newest snapshot (R16, amended 09.12.2026).
    await r.walk(NOW - DAY_MS, 1);
    const trace: string[] = [];
    const store = {
      ...r.stash,
      pruneItems: async (id: number, nowMs: number, limit: number) => {
        const batch = await r.stash.pruneItems(id, nowMs, limit);
        trace.push(`prune ${String(limit)} ${String(batch.ok ? batch.value : -1)}`);
        return batch;
      },
    };
    const clock = {
      nowMs: () => NOW,
      sleep: async (ms: number) => {
        trace.push(`pause ${String(ms)}`);
        return Promise.resolve();
      },
    };
    expect(await r.run({ store, clock })).toBe('changed');
    const full = `prune ${String(ITEMS_PER_BATCH)} ${String(ITEMS_PER_BATCH)}`;
    expect(trace).toEqual([
      full,
      'pause 20',
      full,
      'pause 20',
      `prune ${String(ITEMS_PER_BATCH)} 3`,
      'pause 20',
    ]);
    expect(r.left(old)).toBe(0);
  });

  it('a process killed between two batches leaves the snapshot marked, never read as whole, and a fresh tick finishes it', async () => {
    const r = rigOf();
    const old = await r.walk(NOW - 10 * DAY_MS, ITEMS_PER_BATCH + 1);
    const last = await r.walk(NOW - 10 * DAY_MS + 60_000, 1);
    // Yesterday's walk: the 7 days count back from the newest snapshot (R16, amended 09.12.2026).
    await r.walk(NOW - DAY_MS, 1);
    const killed = Promise.withResolvers<undefined>();
    const dying = {
      nowMs: () => NOW,
      // The process dies in the pause after the first commit: this tick never resumes.
      sleep: async () => {
        killed.resolve(undefined);
        return new Promise<void>(() => undefined);
      },
    };
    const dead = pruneTick({
      store: r.stash,
      clock: dying,
      log: { info: () => undefined, warn: () => undefined },
    })(new AbortController().signal);
    await r.settle(killed.promise);
    expect(await Promise.race([dead, Promise.resolve('never ended')])).toBe('never ended');
    expect([r.left(old), r.stash.itemsPruned(old)]).toEqual([1, { ok: true, value: true }]);
    expect(await r.run()).toBe('changed');
    expect([r.left(old), r.left(last), r.stash.itemsPruned(old)]).toEqual([
      0,
      1,
      { ok: true, value: true },
    ]);
  });

  it('a walk that writes between two batches keeps its items and closes complete', async () => {
    const r = rigOf();
    const old = await r.walk(NOW - 10 * DAY_MS, ITEMS_PER_BATCH + 1);
    await r.walk(NOW - 10 * DAY_MS + 60_000, 1);
    // Yesterday's walk: the 7 days count back from the newest snapshot (R16, amended 09.12.2026).
    await r.walk(NOW - DAY_MS, 1);
    const seen: { id: number } = { id: -1 };
    const beside = {
      nowMs: () => NOW,
      sleep: async () => {
        seen.id = seen.id === -1 ? await r.walk(NOW, 5) : seen.id;
      },
    };
    expect(await r.run({ clock: beside })).toBe('changed');
    expect([r.left(old), r.left(seen.id)]).toEqual([0, 5]);
    expect(r.stash.newestComplete(LEAGUE)).toMatchObject({ value: { id: seen.id } });
  });

  it('a refused read or write ends the tick failed with one warning', async () => {
    const r = rigOf();
    await r.walk(NOW - 10 * DAY_MS, 1);
    await r.walk(NOW - 10 * DAY_MS + 60_000, 1);
    // Yesterday's walk: the 7 days count back from the newest snapshot (R16, amended 09.12.2026).
    await r.walk(NOW - DAY_MS, 1);
    const error = { code: 'store.write', detail: 'x' } as const;
    const store = {
      ...r.stash,
      pruneItems: async () => Promise.resolve({ ok: false, error } as const),
    };
    expect(await r.run({ store })).toBe('failed');
    const unread = {
      ...r.stash,
      heldSnapshots: () => ({ ok: false, error: { code: 'store.read', detail: 'y' } }) as const,
    };
    expect(await r.run({ store: unread })).toBe('failed');
    expect(r.logs).toEqual([
      { event: 'stash-prune.failed', detail: 'x' },
      { event: 'stash-prune.failed', detail: 'y' },
    ]);
  });
});
