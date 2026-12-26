// @layer unit. S29 R9, R15: the one upsert of the listed tabs, the user's tracked choice kept, the idempotent setTracked.
import { describe, expect, it, vi } from 'vitest';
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
import type { StashTabDraft } from './types.ts';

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

const tab = (n: number, type = 'PremiumStash'): StashTabDraft => ({
  id: `t${String(n)}`,
  name: `Tab ${String(n)}`,
  type,
  tabIndex: n,
  colour: n === 0 ? null : '#ff8000',
});
const FOUR = [tab(0, 'CurrencyStash'), tab(1), tab(2, 'NormalStash'), tab(3)] as const;

describe('stash tabs', () => {
  it('four tabs insert in one prepared statement with the NormalStash one untracked, and an empty list writes nothing', async () => {
    const r = rigOf();
    const prepare = vi.spyOn(r.raw, 'prepare');
    await r.run(r.store.upsertTabs(LEAGUE, FOUR, NOW));
    expect(prepare.mock.calls.filter(([sql]) => sql.includes('stash_tabs'))).toHaveLength(1);
    prepare.mockClear();
    expect(await r.run(r.store.upsertTabs(LEAGUE, [], NOW))).toEqual({
      ok: true,
      value: undefined,
    });
    expect(prepare).not.toHaveBeenCalled();

    const tabs = r.store.tabs(LEAGUE);
    expect(tabs.ok && tabs.value).toEqual(
      FOUR.map((t) => ({
        ...t,
        tracked: t.type !== 'NormalStash',
        firstSeenAtMs: NOW,
        lastSeenAtMs: NOW,
      })),
    );
  });

  it("a second list keeps the user's tracked and first_seen_at_ms, and moves name, tab_index and last_seen_at_ms", async () => {
    const r = rigOf();
    await r.run(r.store.upsertTabs(LEAGUE, FOUR, NOW));
    expect(await r.run(r.store.setTracked(LEAGUE, 't2', true))).toEqual({
      ok: true,
      value: 'changed',
    });
    expect(await r.run(r.store.setTracked(LEAGUE, 't1', false))).toEqual({
      ok: true,
      value: 'changed',
    });
    const moved = [
      { ...tab(1), tabIndex: 5 },
      { ...tab(2, 'NormalStash'), name: 'Renamed' },
    ];
    await r.run(r.store.upsertTabs(LEAGUE, moved, NOW + 600_000));

    const tabs = r.store.tabs(LEAGUE);
    expect(
      (tabs.ok ? tabs.value : []).map((t) => [
        t.id,
        t.name,
        t.tabIndex,
        t.tracked,
        t.firstSeenAtMs - NOW,
        t.lastSeenAtMs - NOW,
      ]),
    ).toEqual([
      ['t0', 'Tab 0', 0, true, 0, 0],
      ['t2', 'Renamed', 2, true, 0, 600_000],
      ['t3', 'Tab 3', 3, true, 0, 0],
      ['t1', 'Tab 1', 5, false, 0, 600_000],
    ]);
  });

  it('setTracked twice answers changed then same, and an unknown id or another league not-found', async () => {
    const r = rigOf();
    await r.run(r.store.upsertTabs(LEAGUE, FOUR, NOW));
    const answers = [
      await r.run(r.store.setTracked(LEAGUE, 't1', false)),
      await r.run(r.store.setTracked(LEAGUE, 't1', false)),
      await r.run(r.store.setTracked(LEAGUE, 'nope', false)),
      await r.run(r.store.setTracked(LeagueIdSchema.parse('Standard'), 't1', true)),
    ];
    expect(answers).toEqual([
      { ok: true, value: 'changed' },
      { ok: true, value: 'same' },
      { ok: false, error: 'not-found' },
      { ok: false, error: 'not-found' },
    ]);
  });
});
