// @layer module. S12a R2, S12b R23 (26.12.2026): over real state files, an installation an older build made keeps its watch switches, written out once, and a new one gets the new defaults.
import { join } from 'node:path';
import { openStore, type OpenedStore, type StoreClocks } from '@exile-workbench/store';
import { storeMigrationFolder } from '@exile-workbench/store/codegen';
import { afterEach, describe, expect, it } from 'vitest';
import { marketWatchModule } from '../modules/market-watch/index.ts';
import { shopWatchModule } from '../modules/shop-watch/index.ts';
import { copyIn, plantFile, tempFolders } from './plugins.testkit.ts';
import { keepWatchDefaults } from './watch-defaults.ts';

const NOW = 1_800_000_000_000;
const MARK = 'settings.watch_defaults';
const FIRST_SQL = '0001-meta.sql';
const clocks = {
  nowMs: () => NOW,
  monoMs: () => 0,
  yieldMacrotask: async () => Promise.resolve(),
  setTimeout: () => () => undefined,
} as const satisfies StoreClocks;
const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const;

describe('the watch switches of an older installation', () => {
  const folders = tempFolders();
  const stores: OpenedStore[] = [];
  const closeAll = async (): Promise<void> => {
    for (const store of stores.splice(0)) {
      await store.close();
    }
  };
  afterEach(async () => {
    await closeAll();
    await folders.clean();
  });

  const folder = async (settings: object): Promise<string> => {
    const dir = await folders.make();
    await plantFile(dir, 'settings.json', JSON.stringify(settings));
    return dir;
  };
  /** The store's folder as the build before 0002 handed it. */
  const oldMigrations = async (): Promise<string> => {
    const dir = await folders.make();
    await copyIn(join(storeMigrationFolder.dir, FIRST_SQL), dir);
    return dir;
  };
  const open = async (dir: string, sqlDir = storeMigrationFolder.dir): Promise<OpenedStore> => {
    const opened = await openStore({
      dataDir: dir,
      game: 'poe2',
      migrations: [{ module: 'store', dir: sqlDir }],
      clocks,
      logger: silent,
      settingsSchemas: {
        'shop-watch': shopWatchModule.settings,
        'market-watch': marketWatchModule.settings,
      },
    });
    if (!opened.ok) {
      throw new Error(opened.error.detail);
    }
    stores.push(opened.value);
    return opened.value;
  };
  /** An installation the older build made and closed, opened by this one. */
  const upgraded = async (dir: string): Promise<OpenedStore> => {
    await open(dir, await oldMigrations());
    await closeAll();
    return open(dir);
  };
  /** What settings.json holds, read by a new start. */
  const settingsIn = async (dir: string): Promise<unknown> => {
    await closeAll();
    return (await open(dir)).settings.read();
  };

  it.each([
    [
      'no section keeps both on',
      { v: 1, bank: { background: { enabled: true } } },
      { 'shop-watch': { enabled: true }, 'market-watch': { enabled: true } },
    ],
    [
      'a section keeps its other members and a switch set by hand',
      { v: 1, 'shop-watch': { enabled: false }, 'market-watch': { cutPercent: 25, newer: 1 } },
      {
        'shop-watch': { enabled: false },
        'market-watch': { cutPercent: 25, newer: 1, enabled: true },
      },
    ],
  ])('of an older build: %s, written once', async (_what, before, expected) => {
    const dir = await folder(before);
    const store = await upgraded(dir);

    await keepWatchDefaults({ ...store, logger: silent });

    expect(store.settings.read()).toEqual({ ...before, ...expected });
    expect(store.meta.get(MARK)).toEqual({ ok: true, value: 'kept' });

    await store.settings.update('shop-watch', {});
    await keepWatchDefaults({ ...store, logger: silent });
    expect(await settingsIn(dir)).toEqual({ ...before, ...expected, 'shop-watch': {} });
  });

  it('a new installation gets no mark at its first or second start, and both watches read off', async () => {
    const dir = await folder({ v: 1 });
    for (const start of [1, 2]) {
      const store = await open(dir);
      await keepWatchDefaults({ ...store, logger: silent });
      expect(store.meta.get(MARK), `start ${String(start)}`).toEqual({ ok: true, value: null });
      await closeAll();
    }

    expect(await settingsIn(dir)).toEqual({ v: 1 });
    expect(shopWatchModule.settings.parse({})).toMatchObject({ enabled: false });
    expect(marketWatchModule.settings.parse({})).toMatchObject({ enabled: false });
  });

  it('a settings file that cannot be written leaves the mark, so the next start tries again', async () => {
    const dir = await folder({ v: 1 });
    const store = await upgraded(dir);
    const refused = { ok: false, error: { code: 'store.write', detail: 'disk full' } } as const;
    const full = { read: store.settings.read, update: async () => Promise.resolve(refused) };

    await keepWatchDefaults({ meta: store.meta, settings: full, logger: silent });
    expect(store.meta.get(MARK)).toEqual({ ok: true, value: 'keep' });

    await keepWatchDefaults({ ...store, logger: silent });
    expect(await settingsIn(dir)).toMatchObject({ 'shop-watch': { enabled: true } });
  });
});
