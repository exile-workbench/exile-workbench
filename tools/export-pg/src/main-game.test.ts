// @layer module. S36 R1, R3, R4, R12, AC1, AC3, AC4, AC12: --game picks the database, the store, the paths, the schema check and next; a PoE2 run is S11's.
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { parseJson } from '@exile-workbench/contracts';
import { REQUIRED_MIGRATIONS } from '@exile-workbench/store';
import { createTestStore, exportPgFolders, type TestStore } from '@exile-workbench/store/testing';
import { createFakePg, oldPoe2Tables, type FakePg, type FakeTables } from '../test/fake-pg.ts';
import { createFakeMono } from '../test/fake-mono.ts';
import oldPoe1 from '../test/fixtures/old-poe1/tables.json' with { type: 'json' };
import { createMemoryImageFs, type MemoryImageFs } from './images/png.ts';
import { main, type MainDeps } from './main.ts';
import { openPgPort } from './pg/client.ts';
import { SOURCE_QUERIES } from './pg/guard.ts';

const NOON = Date.UTC(2026, 10, 1, 12, 0, 0);
const DATA_DIR = 'C:/data';
const ARGS = ['--data-dir', DATA_DIR, '--pg-password-file', 'C:/pw.txt'] as const;
const START_DAEMON = 'start the daemon once at this build, stop it, run again';
const STASH_FILES = [
  '0001-stash-tabs.sql',
  '0002-stash-snapshots.sql',
  '0003-stash-snapshot-items.sql',
  '0004-stash-item-prunes.sql',
  '0005-stash-snapshot-counts.sql',
] as const;

type Opened = { readonly dataDir: string; readonly game: string };

type World = {
  readonly h: TestStore;
  readonly fake: FakePg;
  readonly images: MemoryImageFs;
  readonly out: string[];
  readonly err: string[];
  readonly stores: Opened[];
  readonly databases: string[];
  readonly deps: MainDeps;
};

type WorldOpts = {
  readonly tables?: FakeTables;
  /** The applied migrations the store answers, filtered. */
  readonly applied?: (m: { readonly module: string; readonly file: string }) => boolean;
};

/** The old PoE1 database answers its own name and no game stamp. */
const poe1Selects = (): Readonly<Record<string, readonly Readonly<Record<string, unknown>>[]>> => ({
  [SOURCE_QUERIES.database]: [{ name: 'apt_archive' }],
});

const worldOf = (h: TestStore, opts: WorldOpts = {}): World => {
  const fake = createFakePg(opts.tables ?? oldPoe2Tables(), { selects: poe1Selects() });
  const images = createMemoryImageFs();
  const out: string[] = [];
  const err: string[] = [];
  const stores: Opened[] = [];
  const databases: string[] = [];
  const keep = opts.applied ?? (() => true);
  const deps: MainDeps = {
    openStore: async (o) => {
      stores.push({ dataDir: o.dataDir, game: o.game });
      const applied = h.store.exportPg.appliedMigrations();
      return Promise.resolve({
        ok: true,
        value: {
          ...h.store,
          exportPg: {
            ...h.store.exportPg,
            appliedMigrations: () =>
              applied.ok ? { ok: true, value: applied.value.filter(keep) } : applied,
          },
          heldLock: () => ({ enlist: () => null }),
          settingsHandle: () => h.store.settings,
          close: async () => Promise.resolve(),
        },
      });
    },
    openPg: async (o) => {
      databases.push(o.database);
      return openPgPort({
        client: fake.factory,
        clocks: createFakeMono(),
        connectTimeoutMs: 10_000,
      });
    },
    readFile: async () => Promise.resolve('pw\n'),
    imageFs: images,
    clocks: {
      nowMs: () => h.wall.nowMs(),
      monoMs: () => h.mono.monoMs(),
      yieldMacrotask: async () => Promise.resolve(),
      setTimeout: (fn, ms) => h.mono.setTimeout(fn, ms),
    },
    setPriority: () => undefined,
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
  };
  return { h, fake, images, out, err, stores, databases, deps };
};

/** Lets the store's writer and the pacer run on the fake clock, with their real macrotask hops. */
const settle = async <T>(h: TestStore, pending: Promise<T>): Promise<T> => {
  const state = { done: false };
  const finish = (): void => {
    state.done = true;
  };
  pending.then(finish, finish);
  // vi.waitFor polls on real timers, so each turn lets the real macrotask hops run between fake advances.
  await vi.waitFor(
    async () => {
      await h.mono.advanceAsync(100);
      expect(state.done).toBe(true);
    },
    { timeout: 30_000, interval: 0 },
  );
  return pending;
};

const freshStore = (): TestStore => createTestStore({ folders: exportPgFolders(), now: NOON });

const run = async (w: World, extra: readonly string[]): Promise<0 | 1 | 2> =>
  settle(w.h, main([...ARGS, ...extra], w.deps));

const NextSchema = z.looseObject({ next: z.string().nullable() });

const nextOf = (w: World): string | null => {
  expect(w.out).toHaveLength(1);
  const parsed = parseJson(w.out[0] ?? '', NextSchema, 'report');
  if (!parsed.ok) {
    throw new Error(JSON.stringify(parsed.error));
  }
  return parsed.value.next;
};

const RUNS_FILE = 'export-pg-runs/2026-11-01.jsonl';
const archiveText = (h: TestStore, file: string): string =>
  new TextDecoder().decode(h.archive.bytesOf(file) ?? new Uint8Array());

describe('--game', () => {
  it('absent and poe2 run S11s run exactly, poe1 is accepted once, a repeated --game and poe3 exit 2 naming both games before any connect', async () => {
    const absent = worldOf(freshStore());
    const poe2 = worldOf(freshStore());
    expect(await run(absent, [])).toBe(0);
    expect(await run(poe2, ['--game', 'poe2'])).toBe(0);
    expect(poe2.fake.sent).toEqual(absent.fake.sent);
    expect(poe2.out).toEqual(absent.out);
    expect(poe2.err).toEqual(absent.err);
    expect(archiveText(poe2.h, RUNS_FILE)).toBe(archiveText(absent.h, RUNS_FILE));
    expect([...poe2.images.files.keys()]).toEqual([...absent.images.files.keys()]);
    expect(absent.databases).toEqual(['apt_archive_poe2']);
    expect(poe2.databases).toEqual(['apt_archive_poe2']);
    expect(absent.fake.sent).not.toContain(SOURCE_QUERIES.database);

    const once = worldOf(freshStore(), { tables: oldPoe1 });
    expect(await run(once, ['--game', 'poe1'])).toBe(0);
    expect(once.databases).toEqual(['apt_archive']);

    for (const bad of [
      ['--game', 'poe3'],
      ['--game', 'poe1', '--game', 'poe1'],
      ['--game', ''],
    ]) {
      const w = worldOf(freshStore());
      expect(await run(w, bad)).toBe(2);
      expect(w.fake.connects()).toBe(0);
      expect(w.err.join('')).toContain('poe1|poe2');
      expect(w.stores).toEqual([]);
    }
    for (const w of [absent, poe2, once]) {
      await w.h.store.close();
    }
  });
});

describe('paths', () => {
  it('poe1 opens state-poe1.db with game poe1, streams under archive\\poe1, images under vision\\poe1, and poe2 paths equal todays', async () => {
    const poe1 = worldOf(freshStore(), { tables: oldPoe1 });
    expect(await run(poe1, ['--game', 'poe1'])).toBe(0);
    // openStore takes the state file and the archive root from the game (state-<game>.db, archive\<game>).
    expect(poe1.stores).toEqual([{ dataDir: DATA_DIR, game: 'poe1' }]);
    const poe1Images = [...poe1.images.files.keys()];
    expect(poe1Images).toHaveLength(2);
    for (const file of poe1Images) {
      expect(file.startsWith(join(DATA_DIR, 'vision', 'poe1'))).toBe(true);
    }

    const poe2 = worldOf(freshStore());
    expect(await run(poe2, [])).toBe(0);
    expect(poe2.stores).toEqual([{ dataDir: DATA_DIR, game: 'poe2' }]);
    const poe2Images = [...poe2.images.files.keys()];
    expect(poe2Images).toHaveLength(2);
    for (const file of poe2Images) {
      expect(file.startsWith(join(DATA_DIR, 'vision', 'poe2'))).toBe(true);
    }
    await poe1.h.store.close();
    await poe2.h.store.close();
  });
});

describe('schema check', () => {
  it('poe1 without stash 0001-0005 in schema_migrations exits 2 with S11s start-the-daemon message, and poe2 requires REQUIRED_MIGRATIONS alone', async () => {
    const full = freshStore();
    const applied = full.store.exportPg.appliedMigrations();
    expect(
      applied.ok && applied.value.filter((m) => m.module === 'stash').map((m) => m.file),
    ).toEqual([...STASH_FILES]);
    await full.store.close();

    for (const missing of STASH_FILES) {
      const w = worldOf(freshStore(), {
        tables: oldPoe1,
        applied: (m) => !(m.module === 'stash' && m.file === missing),
      });
      expect(await run(w, ['--game', 'poe1'])).toBe(2);
      expect(w.err.join('')).toContain(START_DAEMON);
      expect(w.out).toEqual([]);
      expect(w.h.archive.counts().appends).toBe(0);
      expect(w.images.files.size).toBe(0);
      await w.h.store.close();
    }

    // PoE2: the stash scripts are not asked for, every REQUIRED_MIGRATIONS file still is.
    const noStash = worldOf(freshStore(), { applied: (m) => m.module !== 'stash' });
    expect(await run(noStash, ['--game', 'poe2'])).toBe(0);
    await noStash.h.store.close();
    for (const need of REQUIRED_MIGRATIONS) {
      const w = worldOf(freshStore(), {
        applied: (m) => !(m.module === need.module && m.file === need.file),
      });
      expect(await run(w, ['--game', 'poe2'])).toBe(2);
      expect(w.err.join('')).toContain(START_DAEMON);
      await w.h.store.close();
    }
    // ...and a PoE1 run asks for them too.
    const [first] = REQUIRED_MIGRATIONS;
    const w = worldOf(freshStore(), {
      tables: oldPoe1,
      applied: (m) => !(m.module === first?.module && m.file === first.file),
    });
    expect(await run(w, ['--game', 'poe1'])).toBe(2);
    expect(w.err.join('')).toContain(START_DAEMON);
    await w.h.store.close();
  });
});

describe('next', () => {
  it('a poe1 run that exits 0 prints daemon --rebuild liquidity --game poe1 --data-dir <dir>, a poe2 run S11s next', async () => {
    const poe1 = worldOf(freshStore(), { tables: oldPoe1 });
    expect(await run(poe1, ['--game', 'poe1'])).toBe(0);
    expect(nextOf(poe1)).toBe(`daemon --rebuild liquidity --game poe1 --data-dir ${DATA_DIR}`);
    const poe2 = worldOf(freshStore());
    expect(await run(poe2, ['--game', 'poe2'])).toBe(0);
    expect(nextOf(poe2)).toBe(`daemon --rebuild liquidity --data-dir ${DATA_DIR}`);
    await poe1.h.store.close();
    await poe2.h.store.close();
  });
});
