// @layer unit. S29 R16, AC14: the snapshots holding items, a prune in bounded batches that marks the snapshot first, header kept, space reused.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { LeagueIdSchema } from '@exile-workbench/contracts';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { fullSchemaDb } from '../../testing/full-schema.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { createAppender } from '../archive/appender.ts';
import type { StoreLogger } from '../deps.ts';
import { MUTABLE_TABLES } from '../mutable-tables.ts';
import { guardWriterDb } from '../writer/guarded-db.ts';
import { createWriter } from '../writer/writer.ts';
import { deleteQuery, heldQuery, heldSnapshots, prunedQuery } from './retention.ts';
import { createStashStore } from './stash.ts';
import type { StashItemRow } from './types.ts';

const NOW = Date.UTC(2026, 10, 30, 12, 0, 0);
const LEAGUE = LeagueIdSchema.parse('Mercenaries');

const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

const rigOf = () => {
  const raw = fullSchemaDb();
  const mono = new FakeMonoClock();
  const clocks = fakeStoreClocks(new FakeWallClock(NOW), mono);
  const fault: { code: string | null } = { code: null };
  const writer = createWriter({
    db: guardWriterDb(raw, MUTABLE_TABLES),
    appender: createAppender({
      fs: new MemoryArchive(mono),
      clocks,
      logger: silent,
      onResult: () => undefined,
    }),
    clocks,
    logger: silent,
    commitFault: () => fault.code,
  });
  const store = createStashStore({ writer, readDb: raw, timed: (_name, read) => read() });
  const run = async <T>(write: Promise<T>): Promise<T> => {
    await mono.advanceAsync(0);
    return write;
  };
  return { raw, mono, store, run, fault };
};

type Rig = ReturnType<typeof rigOf>;

const items = (count: number): readonly Omit<StashItemRow, 'tabId'>[] =>
  Array.from({ length: count }, (_, n) => ({
    itemId: `i${String(n).padStart(4, '0')}`,
    typeLine: 'Divine Orb',
    baseType: 'Divine Orb',
    name: '',
    frameType: 5,
    stackSize: 1,
    ilvl: null,
    unitChaos: 200,
    matchKind: 'exact',
  }));

/** A walk of two tabs, `count` items each, closed complete unless `open`. */
const walked = async (r: Rig, count: number, as: 'complete' | 'open' = 'complete') => {
  const opened = await r.run(r.store.openSnapshot(LEAGUE, NOW));
  const id = opened.ok ? opened.value : -1;
  await r.run(r.store.writeTabItems(id, 'a', items(count)));
  await r.run(r.store.writeTabItems(id, 'b', items(count)));
  if (as === 'complete') {
    await r.run(
      r.store.closeSnapshot(id, {
        complete: true,
        totalChaos: 400 * count,
        divineChaos: 200,
        tabsWalked: 2,
        closedAtMs: NOW + 1,
        passAtMs: NOW,
      }),
    );
  }
  return id;
};

const held = (r: Rig) => {
  const read = r.store.heldSnapshots();
  return read.ok ? read.value : [];
};

const left = (r: Rig, id: number): number => {
  const read = r.store.items(id, null, 500);
  return read.ok ? read.value.length : -1;
};

const pages = (r: Rig): number =>
  z.number().parse(r.raw.prepare('PRAGMA page_count').pluck().get());

describe('stash retention', () => {
  it('heldSnapshots reads by bounded pages of ids, and a store holding more than one page is still judged whole', async () => {
    const r = rigOf();
    const ids = [await walked(r, 1), await walked(r, 1), await walked(r, 1)];
    await walked(r, 1, 'open');
    ids.push(await walked(r, 1), await walked(r, 1));
    expect(heldSnapshots(r.raw, 2).map((s) => s.id)).toEqual(ids);
    expect(heldSnapshots(r.raw, 2)).toEqual(held(r));
    const q = heldQuery(0, 2);
    expect(r.raw.prepare(q.sql).all(...q.parameters)).toHaveLength(2);
  });

  it('heldSnapshots answers the closed snapshots holding items, never an empty or an open one', async () => {
    const r = rigOf();
    expect(held(r)).toEqual([]);
    const full = await walked(r, 1);
    await walked(r, 0);
    await walked(r, 1, 'open');
    expect(held(r)).toEqual([
      { id: full, league: LEAGUE, takenAtMs: NOW, complete: true, pruning: false },
    ]);
  });

  it('pruneItems marks the snapshot in its first batch, deletes at most the asked rows of it only, and answers how many', async () => {
    const r = rigOf();
    const id = await walked(r, 2);
    const other = await walked(r, 2);
    const header = r.store.snapshots(LEAGUE, null, 10);
    expect(r.store.itemsPruned(id)).toEqual({ ok: true, value: false });
    expect(await r.run(r.store.pruneItems(id, NOW, 3))).toEqual({ ok: true, value: 3 });
    expect(r.store.itemsPruned(id)).toEqual({ ok: true, value: true });
    expect(held(r)).toMatchObject([
      { id, pruning: true },
      { id: other, pruning: false },
    ]);
    expect(await r.run(r.store.pruneItems(id, NOW + 1, 3))).toEqual({ ok: true, value: 1 });
    expect(await r.run(r.store.pruneItems(id, NOW + 2, 3))).toEqual({ ok: true, value: 0 });
    expect([left(r, id), left(r, other)]).toEqual([0, 4]);
    expect(held(r)).toMatchObject([{ id: other }]);
    expect(r.store.itemsPruned(other)).toEqual({ ok: true, value: false });
    expect(r.store.snapshots(LEAGUE, null, 10)).toEqual(header);
    expect(r.raw.prepare('SELECT * FROM stash_item_prunes').all()).toEqual([
      { snapshot_id: id, pruned_at_ms: NOW },
    ]);
  });

  it('a batch whose commit fails keeps its rows and writes no mark until its retry commits', async () => {
    const r = rigOf();
    const id = await walked(r, 2);
    r.fault.code = 'SQLITE_FULL';
    const pending = r.store.pruneItems(id, NOW, 3);
    await r.mono.advanceAsync(0);
    expect([left(r, id), r.store.itemsPruned(id)]).toEqual([4, { ok: true, value: false }]);
    r.fault.code = null;
    await r.mono.advanceAsync(60_000);
    expect(await pending).toEqual({ ok: true, value: 3 });
    expect(left(r, id)).toBe(1);
  });

  it('an open snapshot is never pruned: no mark, no row', async () => {
    const r = rigOf();
    const id = await walked(r, 2, 'open');
    expect(await r.run(r.store.pruneItems(id, NOW, 3))).toEqual({ ok: true, value: 0 });
    expect([left(r, id), r.store.itemsPruned(id)]).toEqual([4, { ok: true, value: false }]);
  });

  it('the pages of pruned items are reused by the next walk: the file does not grow', async () => {
    const r = rigOf();
    const id = await walked(r, 200);
    await walked(r, 200);
    const before = pages(r);
    await r.run(r.store.pruneItems(id, NOW, 1000));
    await walked(r, 200);
    expect(pages(r) - before).toBeLessThanOrEqual(1);
  });

  it('each read and the batch delete plan as a SEARCH with no SCAN of a stash table', () => {
    const db = fullSchemaDb();
    for (const q of [heldQuery(0, 1000), prunedQuery(1), deleteQuery(1, 500)]) {
      const plan = db
        .prepare(`EXPLAIN QUERY PLAN ${q.sql}`)
        .all(...q.parameters)
        .map((row) => z.object({ detail: z.string() }).parse(row).detail);
      expect(plan.some((line) => line.startsWith('SEARCH'))).toBe(true);
      expect(plan.filter((line) => /^SCAN (?:stash_|s\b|p\b)/.test(line))).toEqual([]);
    }
    db.close();
  });
});
