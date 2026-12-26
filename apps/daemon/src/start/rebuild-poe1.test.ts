// @layer module. S26 R8, AC7, AC8: the rebuild command over PoE1's state file alone, over temp data folders written by the daemon's own store opens.
import { createHash } from 'node:crypto';
// eslint-disable-next-line no-restricted-imports -- AC7, AC8 build temp data folders, hash the state files and put an older state file back (S26 AC7, AC8)
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseJson } from '@exile-workbench/contracts';
import {
  DERIVERS,
  type DerivedRow,
  type Deriver,
  type OpenedStore,
  type Store,
} from '@exile-workbench/store';
import { fetchRecord } from '@exile-workbench/store/testing';
import { fakeClock } from './rebuild.testing.ts';
import { runRebuild } from './rebuild.ts';
import { createStoreLog, openDaemonStore, openStateStores } from './store.ts';

const NOON_27 = Date.UTC(2026, 9, 27, 12, 0, 0);
const NOON_28 = Date.UTC(2026, 9, 28, 12, 0, 0);
const DAY_27 = 'trade-fetch/2026-10-27.jsonl';
// The lock's whole retry window (S5 R2): a clock that jumps it per read gives a held lock one try.
const LOCK_WINDOW_MS = 10_000;

/** One PoE1 fetch line of 10 entries, resolved once its rows are committed. */
const appendFetch = async (store: Store): Promise<void> => {
  const appended = await store.archive.append(
    fetchRecord({ id: 'fetch-poe1', game: 'poe1', rows: 10, ts: NOON_27 }),
    new AbortController().signal,
  );
  if (!appended.ok) {
    throw new Error(`append failed: ${appended.error.detail}`);
  }
  await expect
    .poll(async () =>
      store.reads.run(
        'rebuild.countsByFile',
        { table: 'listing_snapshots' },
        { deadlineMs: LOCK_WINDOW_MS },
      ),
    )
    .toEqual({ ok: true, value: [{ file: DAY_27, rows: 10 }] });
};

type LockTry = 'taken' | 'store-locked' | 'other';

/** One try at daemon.lock through a PoE1 store open, its store closed at once: the try itself runs in this call. */
const tryOpen = async (dataDir: string): Promise<LockTry> => {
  const store = await openDaemonStore({
    dataDir,
    game: 'poe1',
    clock: fakeClock({ ms: NOON_28 }, LOCK_WINDOW_MS),
    modules: [],
    log: createStoreLog(),
    tailRepair: false,
  });
  if (!store.ok) {
    return store.error.reason === 'store-locked' ? 'store-locked' : 'other';
  }
  await store.value.close();
  return 'taken';
};

type Rebuilt = {
  readonly exit: number;
  readonly lines: readonly string[];
  readonly whileDeriving: readonly LockTry[];
  readonly afterReport: readonly LockTry[];
};

/** Runs the command over PoE1, one lock try inside every derived line and one as the report line is printed. */
const rebuildPoe1 = async (mode: 'verify' | 'repair', dataDir: string): Promise<Rebuilt> => {
  const lines: string[] = [];
  const during: Promise<LockTry>[] = [];
  const after: Promise<LockTry>[] = [];
  const derivers = DERIVERS.map((deriver): Deriver<DerivedRow> => ({
    ...deriver,
    derive: (record, ref) => {
      during.push(tryOpen(dataDir));
      return deriver.derive(record, ref);
    },
  }));
  const exit = await runRebuild({
    mode,
    game: 'poe1',
    from: null,
    dataDir,
    modules: [],
    clock: fakeClock({ ms: NOON_28 }),
    io: {
      stdout: (line) => {
        lines.push(line);
        after.push(tryOpen(dataDir));
      },
      stderr: () => undefined,
    },
    derivers,
  });
  return {
    exit,
    lines,
    whileDeriving: await Promise.all(during),
    afterReport: await Promise.all(after),
  };
};

const NO_ASKS = { file: DAY_27, expected: 0, found: 0, state: 'ok' } as const;

const reportOf = (lines: readonly string[]): unknown => {
  expect(lines).toHaveLength(1);
  const parsed = parseJson(lines[0] ?? '', z.unknown(), 'RebuildReport');
  return parsed.ok ? parsed.value : null;
};

const sha256 = (path: string): string =>
  createHash('sha256').update(readFileSync(path)).digest('hex');

describe('rebuild poe1', () => {
  const made: string[] = [];
  const closers: (() => Promise<void>)[] = [];

  const tempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'ew-daemon-rebuild-poe1-'));
    made.push(dir);
    return dir;
  };

  const optionsFor = (dataDir: string) => ({
    dataDir,
    clock: fakeClock({ ms: NOON_27 }),
    modules: [],
    log: createStoreLog(),
  });

  /** PoE1's store alone, as `--rebuild repair --game poe1` opens it. */
  const openPoe1Alone = async (dataDir: string): Promise<OpenedStore> => {
    const store = await openDaemonStore({ ...optionsFor(dataDir), game: 'poe1' });
    if (!store.ok) {
      throw new Error(`open failed: ${store.error.reason} ${store.error.detail}`);
    }
    return store.value;
  };

  /** A folder whose only state file is an empty state-poe1.db, its archive holding the fetch line its rows are lost from. */
  const lostRows = async (): Promise<string> => {
    const dataDir = tempDir();
    const state = join(dataDir, 'state-poe1.db');
    await (await openPoe1Alone(dataDir)).close();
    const empty = join(dataDir, 'empty.db');
    copyFileSync(state, empty);
    const store = await openPoe1Alone(dataDir);
    await appendFetch(store);
    await store.close();
    copyFileSync(empty, state);
    return dataDir;
  };

  afterEach(async () => {
    for (const close of closers.splice(0)) {
      await close();
    }
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('verify with game poe1 beside both open stores prints one report line naming poe1 with no mismatch, exits 0, and leaves the sha256 of state-poe2.db unchanged', async () => {
    const dataDir = tempDir();
    const stores = await openStateStores(optionsFor(dataDir), ({ close }) => {
      closers.unshift(close);
    });
    const poe1 = stores.ok ? stores.value.poe1 : null;
    if (poe1 === null) {
      throw new Error('the store pair did not open');
    }
    await appendFetch(poe1);
    const poe2Files = ['state-poe2.db', 'state-poe2.db-wal'].map((name) => join(dataDir, name));
    const before = poe2Files.map(sha256);

    const verified = await rebuildPoe1('verify', dataDir);

    expect(verified.exit).toBe(0);
    expect(reportOf(verified.lines)).toEqual({
      mode: 'verify',
      game: 'poe1',
      exit: 0,
      // S28 R3: the second deriver (my_listing_asks) counts its own rows per file, none for a non-shop fetch.
      files: [{ file: DAY_27, expected: 10, found: 10, state: 'ok' }, NO_ASKS],
      reason: null,
    });
    expect(poe2Files.map(sha256)).toEqual(before);
    // The running daemon's lock stayed its own.
    expect(verified.afterReport).toEqual(['store-locked']);
  });

  it('repair with game poe1 holds daemon.lock while its deriver runs, creates no state-poe2.db, and a store open after its report line takes the lock, also when the repair answers incomplete', async () => {
    const dataDir = await lostRows();

    const repaired = await rebuildPoe1('repair', dataDir);

    expect(repaired.exit).toBe(0);
    expect(reportOf(repaired.lines)).toEqual({
      mode: 'repair',
      game: 'poe1',
      exit: 0,
      files: [
        { file: DAY_27, inserted: 10 },
        { file: DAY_27, inserted: 0 },
      ],
      refused: [],
      incomplete: null,
      reason: null,
    });
    // One line, read by both derivers.
    expect(repaired.whileDeriving).toEqual(['store-locked', 'store-locked']);
    expect(repaired.afterReport).toEqual(['taken']);
    expect(existsSync(join(dataDir, 'state-poe2.db'))).toBe(false);
    const verified = await rebuildPoe1('verify', dataDir);
    expect(reportOf(verified.lines)).toMatchObject({
      exit: 0,
      files: [{ file: DAY_27, expected: 10, found: 10, state: 'ok' }, NO_ASKS],
    });

    // A file where the stream folder belongs: listing it fails, so the run stops before any op.
    const unreadable = await lostRows();
    const stream = join(unreadable, 'archive', 'poe1', 'trade-fetch');
    rmSync(stream, { recursive: true });
    writeFileSync(stream, 'not a folder');
    const stopped = await rebuildPoe1('repair', unreadable);
    expect(stopped.exit).toBe(2);
    expect(reportOf(stopped.lines)).toMatchObject({
      mode: 'repair',
      game: 'poe1',
      exit: 2,
      files: [],
      incomplete: { file: 'trade-fetch' },
      reason: null,
    });
    expect(stopped.afterReport).toEqual(['taken']);
    expect(existsSync(join(unreadable, 'state-poe2.db'))).toBe(false);
  });
});
