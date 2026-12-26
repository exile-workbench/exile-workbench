// @layer unit. S29 R9, R10: a snapshot closes exactly once, a tab's items land together or not at all, a snapshot left open closes interrupted.
import { describe, expect, it } from 'vitest';
import { LeagueIdSchema } from '@exile-workbench/contracts';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { fullSchemaDb } from '../../testing/full-schema.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { createAppender } from '../archive/appender.ts';
import type { StoreLogger } from '../deps.ts';
import { MUTABLE_TABLES } from '../mutable-tables.ts';
import { guardWriterDb } from '../writer/guarded-db.ts';
import { createWriter } from '../writer/writer.ts';
import { createStashStore } from './stash.ts';
import type { SnapshotClose, StashItemRow } from './types.ts';

const NOW = Date.UTC(2026, 10, 30, 12, 0, 0);
const LEAGUE = LeagueIdSchema.parse('Mercenaries');

const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

/** The store over the guarded writer, reading the same memory database; `run` settles one write. */
const rigOf = () => {
  const raw = fullSchemaDb();
  const mono = new FakeMonoClock();
  const clocks = fakeStoreClocks(new FakeWallClock(NOW), mono);
  const appender = createAppender({
    fs: new MemoryArchive(mono),
    clocks,
    logger: silent,
    onResult: () => undefined,
  });
  const writer = createWriter({
    db: guardWriterDb(raw, MUTABLE_TABLES),
    appender,
    clocks,
    logger: silent,
  });
  const store = createStashStore({ writer, readDb: raw, timed: (_name, read) => read() });
  const run = async <T>(write: Promise<T>): Promise<T> => {
    await mono.advanceAsync(0);
    return write;
  };
  return { raw, store, run };
};

const DONE: SnapshotClose = {
  complete: true,
  totalChaos: 4258.8,
  divineChaos: 349.9,
  tabsWalked: 3,
  closedAtMs: NOW + 1,
  passAtMs: NOW - 60_000,
} as const;

const item = (itemId: string, unitChaos: number | null = null): Omit<StashItemRow, 'tabId'> => ({
  itemId,
  typeLine: 'Divine Orb',
  baseType: 'Divine Orb',
  name: '',
  frameType: 5,
  stackSize: 12,
  ilvl: null,
  unitChaos,
  matchKind: unitChaos === null ? 'none' : 'exact',
});

const opened = async (r: ReturnType<typeof rigOf>, at = NOW): Promise<number> => {
  const id = await r.run(r.store.openSnapshot(LEAGUE, at));
  return id.ok ? id.value : -1;
};

const snapshotsOf = (r: ReturnType<typeof rigOf>) => {
  const page = r.store.snapshots(LEAGUE, null, 10);
  return page.ok ? page.value : [];
};

describe('stash snapshots', () => {
  it('close writes once: a second close is already-closed and changes nothing, a close of no snapshot too', async () => {
    const r = rigOf();
    const id = await opened(r);
    expect(await r.run(r.store.closeSnapshot(id, DONE))).toEqual({ ok: true, value: 'closed' });
    const again = await r.run(
      r.store.closeSnapshot(id, {
        complete: false,
        error: 'x',
        tabsWalked: 0,
        closedAtMs: NOW + 9,
        passAtMs: null,
      }),
    );
    expect(again).toEqual({ ok: false, error: 'already-closed' });
    expect(await r.run(r.store.closeSnapshot(99, DONE))).toEqual({
      ok: false,
      error: 'already-closed',
    });
    expect(snapshotsOf(r)).toEqual([
      {
        id,
        takenAtMs: NOW,
        closedAtMs: NOW + 1,
        complete: true,
        totalChaos: 4258.8,
        divineChaos: 349.9,
        passAtMs: NOW - 60_000,
        tabsWalked: 3,
        error: null,
      },
    ]);
  });

  it('an incomplete close holds its error and its walked tabs and no total', async () => {
    const r = rigOf();
    const id = await opened(r);
    await r.run(
      r.store.closeSnapshot(id, {
        complete: false,
        error: 'trade-error 429',
        tabsWalked: 1,
        closedAtMs: NOW + 1,
        passAtMs: NOW - 5,
      }),
    );
    expect(snapshotsOf(r)).toEqual([
      {
        id,
        takenAtMs: NOW,
        closedAtMs: NOW + 1,
        complete: false,
        totalChaos: null,
        divineChaos: null,
        passAtMs: NOW - 5,
        tabsWalked: 1,
        error: 'trade-error 429',
      },
    ]);
  });

  it("a tab's items are written together, and a tab holding one id twice writes none", async () => {
    const r = rigOf();
    const id = await opened(r);
    expect(await r.run(r.store.writeTabItems(id, 'a', [item('i1', 349.9), item('i2')]))).toEqual({
      ok: true,
      value: undefined,
    });
    const refused = await r.run(r.store.writeTabItems(id, 'b', [item('i1'), item('i1')]));
    expect(refused).toMatchObject({ ok: false, error: { code: 'store.write' } });
    const items = r.store.items(id, null, 10);
    expect(
      (items.ok ? items.value : []).map((i) => [i.tabId, i.itemId, i.unitChaos, i.matchKind]),
    ).toEqual([
      ['a', 'i1', 349.9, 'exact'],
      ['a', 'i2', null, 'none'],
    ]);
  });

  it('closeInterrupted closes every open snapshot incomplete with error interrupted and leaves a closed one', async () => {
    const r = rigOf();
    const done = await opened(r);
    await r.run(r.store.closeSnapshot(done, DONE));
    const left = await opened(r, NOW + 5);
    expect(await r.run(r.store.closeInterrupted(NOW + 9))).toEqual({ ok: true, value: 1 });
    expect(await r.run(r.store.closeInterrupted(NOW + 10))).toEqual({ ok: true, value: 0 });
    expect(snapshotsOf(r).map((s) => [s.id, s.complete, s.error, s.closedAtMs])).toEqual([
      [left, false, 'interrupted', NOW + 9],
      [done, true, null, NOW + 1],
    ]);
  });
});
