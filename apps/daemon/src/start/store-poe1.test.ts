// @layer module. S25 R6: the start's second store, state-poe1.db on the PoE2 store's lock and settings; its failure is one warn line, never the start's.
// eslint-disable-next-line no-restricted-imports -- the test owns a temp data dir
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OpenedStore } from '@exile-workbench/store';
import { afterEach, describe, expect, it } from 'vitest';
import type { Clock } from '../adapters/clock.ts';
import { marketWatchModule } from '../modules/market-watch/index.ts';
import { shopWatchModule } from '../modules/shop-watch/index.ts';
import { tradeModule } from '../modules/trade/index.ts';
import {
  createStoreLog,
  openDaemonStore,
  openPoe1Store,
  openStateStores,
  readSettings,
  type StoreStartOptions,
} from './store.ts';
import { tradeReadsOf } from './trade.ts';

type Seen = [level: string, obj: object, msg: string];

const stillClock = {
  nowMs: () => 1_800_000_000_000,
  monoMs: () => 0,
  sleep: async () => Promise.resolve(),
  setTimer: () => () => undefined,
  random: () => 0,
  runId: () => 'a'.repeat(32),
} as const satisfies Clock;

const sink = (seen: Seen[]) => ({
  info: (obj: object, msg: string) => seen.push(['info', obj, msg]),
  warn: (obj: object, msg: string) => seen.push(['warn', obj, msg]),
  error: (obj: object, msg: string) => seen.push(['error', obj, msg]),
});

const optionsFor = (dataDir: string, seen: Seen[]): StoreStartOptions => {
  const log = createStoreLog();
  log.attach(sink(seen));
  return { dataDir, clock: stillClock, modules: [], log };
};

type TakesGame<T> = 'game' extends keyof T ? true : false;

describe('openPoe1Store', () => {
  const made: string[] = [];
  const opened: OpenedStore[] = [];

  afterEach(async () => {
    for (const store of opened.splice(0)) {
      await store.close();
    }
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const openFirst = async (opts: StoreStartOptions): Promise<OpenedStore> => {
    const first = await openDaemonStore(opts);
    if (!first.ok) {
      throw new Error(first.error.detail);
    }
    opened.push(first.value);
    return first.value;
  };

  it('opens state-poe1.db with shared from the poe2 store, and a planted poe2 stamp answers Err store.wrong_game with one store.poe1-open-failed warn line naming the code and detail while the poe2 store stays open', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ew-start-poe1-'));
    made.push(dataDir);
    const seen: Seen[] = [];
    const opts = optionsFor(dataDir, seen);
    const first = await openFirst(opts);

    const poe1 = await openPoe1Store(first, opts);

    expect(poe1.ok ? poe1.value.meta.get('store_game') : poe1.error).toEqual({
      ok: true,
      value: 'poe1',
    });
    expect(poe1.ok && poe1.value.heldLock() === first.heldLock()).toBe(true);
    if (poe1.ok) {
      opened.unshift(poe1.value);
    }

    const plantedDir = mkdtempSync(join(tmpdir(), 'ew-start-poe1-'));
    made.push(plantedDir);
    // A poe2-stamped file under the poe1 name: a closed PoE2 store's file, copied (its WAL truncated at close).
    const source = await openDaemonStore(optionsFor(join(plantedDir, 'source'), []));
    if (!source.ok) {
      throw new Error(source.error.detail);
    }
    await source.value.close();
    copyFileSync(join(plantedDir, 'source', 'state-poe2.db'), join(plantedDir, 'state-poe1.db'));
    const plantedSeen: Seen[] = [];
    const plantedOpts = optionsFor(plantedDir, plantedSeen);
    const holder = await openFirst(plantedOpts);

    const refused = await openPoe1Store(holder, plantedOpts);

    const detail = `${join(plantedDir, 'state-poe1.db')} is stamped "poe2", not poe1`;
    expect(refused.ok ? 'ok' : refused.error).toEqual({ code: 'store.wrong_game', detail });
    expect(plantedSeen.filter(([, , msg]) => msg === 'store.poe1-open-failed')).toEqual([
      ['warn', { code: 'store.wrong_game', detail }, 'store.poe1-open-failed'],
    ]);
    expect(holder.meta.get('store_game')).toEqual({ ok: true, value: 'poe2' });
    expect(seen.filter(([, , msg]) => msg === 'store.poe1-open-failed')).toEqual([]);
  });

  it("each store's own log lines carry its game (fix-round W3): the store.read_worker line of each open names poe2, then poe1", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ew-start-poe1-'));
    made.push(dataDir);
    const seen: Seen[] = [];

    const stores = await openStateStores(optionsFor(dataDir, seen), () => undefined);
    if (stores.ok) {
      opened.push(...[stores.value.poe1, stores.value.poe2].filter((s) => s !== null));
    }

    expect(seen.filter(([, , msg]) => msg === 'store.read_worker')).toEqual([
      ['info', { game: 'poe2', readWorker: 'in-thread' }, 'store.read_worker'],
      ['info', { game: 'poe1', readWorker: 'in-thread' }, 'store.read_worker'],
    ]);
  });

  it('a data folder of an older build hands its start the watches it had: the mark of migration 0002 is settled before any section is read (S12b E-S12b-18)', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ew-start-poe1-'));
    made.push(dataDir);
    const modules = [shopWatchModule, marketWatchModule];
    const before = await openDaemonStore({ ...optionsFor(dataDir, []), modules });
    if (!before.ok) {
      throw new Error(before.error.detail);
    }
    await before.value.meta.putDurable('settings.watch_defaults', 'keep');
    await before.value.close();

    const stores = await openStateStores({ ...optionsFor(dataDir, []), modules }, () => undefined);
    if (stores.ok) {
      opened.push(...[stores.value.poe1, stores.value.poe2].filter((s) => s !== null));
    }

    expect(stores.ok ? stores.value.poe2.settings.read() : stores).toEqual({
      v: 1,
      'shop-watch': { enabled: true },
      'market-watch': { enabled: true },
    });
  });

  it('a trade.poe1League that fails LeagueIdSchema degrades PoE1 only (D12): both stores open, the settings step passes, leagueOf poe1 answers null with one trade.poe1-league-invalid warn line, and PoE2 keeps its league', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ew-start-poe1-'));
    made.push(dataDir);
    const trade = { poe1League: 'a/b', poe2League: 'Rise of the Abyssal' };
    writeFileSync(join(dataDir, 'settings.json'), JSON.stringify({ v: 1, trade }));
    const seen: Seen[] = [];
    const opts = { ...optionsFor(dataDir, seen), modules: [tradeModule] };

    const stores = await openStateStores(opts, () => undefined);
    if (stores.ok) {
      opened.push(...[stores.value.poe1, stores.value.poe2].filter((s) => s !== null));
    }
    const settings = stores.ok
      ? readSettings(dataDir, stores.value.poe2.settings.read(), opts.modules)
      : stores;
    const reads = tradeReadsOf(
      settings.ok ? settings.value.modules.get('trade') : null,
      sink(seen),
    );

    expect([stores.ok, stores.ok && stores.value.poe1 !== null, settings.ok]).toEqual([
      true,
      true,
      true,
    ]);
    expect([reads.leagueOf('poe1'), reads.leagueOf('poe2'), reads.poe2League()]).toEqual([
      null,
      'Rise of the Abyssal',
      'Rise of the Abyssal',
    ]);
    expect(seen.filter(([, , msg]) => msg === 'trade.poe1-league-invalid')).toHaveLength(1);
  });

  it('openStateStores and openPoe1Store take no game: they open both games', () => {
    // tsc is the check: a wrong literal does not compile.
    const takesGame: readonly [
      pair: TakesGame<Parameters<typeof openStateStores>[0]>,
      poe1: TakesGame<Parameters<typeof openPoe1Store>[1]>,
      one: TakesGame<Parameters<typeof openDaemonStore>[0]>,
    ] = [false, false, true];
    expect(takesGame).toEqual([false, false, true]);
  });
});
