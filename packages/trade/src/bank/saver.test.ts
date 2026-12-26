// @layer unit. The durable saver (R22, R24): one save at a time, skip of identical bytes, the 250 ms race and the one retry (AC46).
import { describe, expect, it } from 'vitest';
import { createFakeClock } from '../testing/fake-clock.ts';
import { createFakeLog } from '../testing/fake-log.ts';
import { createFakeStore } from '../testing/fake-store.ts';
import { createSaver, type Saver } from './saver.ts';
import type { RowKey } from './types.ts';

const SNAPSHOT: RowKey = { kind: 'snapshot', id: 'own' } as const;
const HISTORY: RowKey = { kind: 'history', id: 'acc' } as const;

const setup = (): {
  readonly clock: ReturnType<typeof createFakeClock>;
  readonly store: ReturnType<typeof createFakeStore>;
  readonly log: ReturnType<typeof createFakeLog>;
  readonly saver: Saver;
} => {
  const clock = createFakeClock({ monoMs: 0 });
  const store = createFakeStore({ clock });
  const log = createFakeLog();
  const saver = createSaver({ store, mono: clock.mono, log });
  return { clock, store, log, saver };
};

const durableCalls = (store: ReturnType<typeof createFakeStore>): readonly unknown[] =>
  store.calls.filter((c) => c.kind === 'putDurable').map((c) => [c.row.kind, c.json, c.atMs]);

describe('saver', () => {
  it('a putDurable failing once is retried at once, failing twice shows 1 consecutive failure after exactly 2 calls, and one that never resolves starts its second attempt at 250 ms so the pass resolves at 500 ms', async () => {
    // Fails once: retried at once, the save resolves stored.
    const once = setup();
    once.store.scriptPutDurable(['reject', 'ok']);
    const first = await once.saver.save([{ row: SNAPSHOT, json: 'a' }], { force: false });
    expect(first).toEqual({ ok: true, atMs: 0 });
    expect(durableCalls(once.store)).toEqual([
      ['snapshot', 'a', 0],
      ['snapshot', 'a', 0],
    ]);
    expect(once.saver.health()).toEqual({ consecutiveFailures: 0, lastStoredMs: 0 });

    // Fails twice: exactly 2 calls, 1 consecutive failure, the save still resolves.
    const twice = setup();
    twice.store.scriptPutDurable(['reject', 'reject']);
    const second = await twice.saver.save([{ row: SNAPSHOT, json: 'a' }], { force: false });
    expect(second).toEqual({ ok: false, atMs: 0 });
    expect(durableCalls(twice.store)).toHaveLength(2);
    expect(twice.saver.health()).toEqual({ consecutiveFailures: 1, lastStoredMs: null });

    // Never resolves: the second attempt starts at 250 ms, the save resolves at 500 ms.
    const never = setup();
    never.store.scriptPutDurable(['never', 'never']);
    const pending = never.saver.save([{ row: SNAPSHOT, json: 'a' }], { force: false });
    never.clock.advance(249);
    expect(durableCalls(never.store)).toEqual([['snapshot', 'a', 0]]);
    never.clock.advance(1);
    expect(durableCalls(never.store)).toEqual([
      ['snapshot', 'a', 0],
      ['snapshot', 'a', 250],
    ]);
    never.clock.advance(250);
    expect(await pending).toEqual({ ok: false, atMs: 500 });
    expect(never.saver.health()).toEqual({ consecutiveFailures: 1, lastStoredMs: null });
  });

  it('skips rows byte-identical to the last stored ones unless forced', async () => {
    const { store, saver } = setup();
    await saver.save(
      [
        { row: SNAPSHOT, json: 'a' },
        { row: HISTORY, json: 'h' },
      ],
      { force: false },
    );
    await saver.save(
      [
        { row: SNAPSHOT, json: 'b' },
        { row: HISTORY, json: 'h' },
      ],
      { force: false },
    );
    expect(await saver.save([{ row: SNAPSHOT, json: 'b' }], { force: false })).toEqual({
      ok: true,
      atMs: 0,
    });
    await saver.save([{ row: SNAPSHOT, json: 'b' }], { force: true });
    expect(durableCalls(store)).toEqual([
      ['snapshot', 'a', 0],
      ['history', 'h', 0],
      ['snapshot', 'b', 0],
      ['snapshot', 'b', 0],
    ]);
  });

  it('a failed save stores nothing, so the same bytes are written again next time', async () => {
    const { store, saver } = setup();
    store.scriptPutDurable(['reject', 'reject']);
    await saver.save([{ row: SNAPSHOT, json: 'a' }], { force: false });
    await saver.save([{ row: SNAPSHOT, json: 'a' }], { force: false });
    expect(durableCalls(store)).toHaveLength(3);
    expect(saver.health()).toEqual({ consecutiveFailures: 0, lastStoredMs: 0 });
  });

  it('runs one save at a time and the waiting saves merge into one carrying the newest state', async () => {
    const { clock, store, saver } = setup();
    store.scriptPutDurable([{ delayMs: 100 }]);
    const p1 = saver.save([{ row: SNAPSHOT, json: 'a1' }], { force: false });
    const p2 = saver.save([{ row: SNAPSHOT, json: 'a2' }], { force: false });
    const p3 = saver.save([{ row: SNAPSHOT, json: 'a3' }], { force: false });
    expect(durableCalls(store)).toEqual([['snapshot', 'a1', 0]]);
    clock.advance(100);
    expect(await p1).toEqual({ ok: true, atMs: 100 });
    expect(await p2).toEqual({ ok: true, atMs: 100 });
    expect(await p3).toEqual({ ok: true, atMs: 100 });
    expect(durableCalls(store)).toEqual([
      ['snapshot', 'a1', 0],
      ['snapshot', 'a3', 100],
    ]);
    expect(saver.health()).toEqual({ consecutiveFailures: 0, lastStoredMs: 100 });
  });

  it('counts one failure per save however many rows it carries, and retries only the rows not stored', async () => {
    const { store, saver } = setup();
    store.scriptPutDurable(['ok', 'reject', 'reject']);
    const outcome = await saver.save(
      [
        { row: SNAPSHOT, json: 'a' },
        { row: HISTORY, json: 'h' },
      ],
      { force: false },
    );
    expect(outcome).toEqual({ ok: false, atMs: 0 });
    expect(durableCalls(store)).toEqual([
      ['snapshot', 'a', 0],
      ['history', 'h', 0],
      ['history', 'h', 0],
    ]);
    expect(saver.health()).toEqual({ consecutiveFailures: 1, lastStoredMs: null });
  });
});
