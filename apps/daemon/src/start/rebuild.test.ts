// @layer module. The daemon rebuild command (S9 R26, R28, R31, AC42, AC51) over temp data folders written by openDaemonStore, the copy made by snapshotStateFile.
// eslint-disable-next-line no-restricted-imports -- AC42, AC51 build temp data folders and run the restore procedure's copy and deletes (S9 constraints)
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseJson } from '@exile-workbench/contracts';
import {
  DERIVERS,
  snapshotStateFile,
  type DerivedRow,
  type Deriver,
  type Store,
} from '@exile-workbench/store';
import { fetchRecord } from '@exile-workbench/store/testing';
import { fakeClock, type Wall } from './rebuild.testing.ts';
import { runRebuild } from './rebuild.ts';
import { createStoreLog, openDaemonStore } from './store.ts';

const NOON_27 = Date.UTC(2026, 9, 27, 12, 0, 0);
const NOON_28 = Date.UTC(2026, 9, 28, 12, 0, 0);
const DAY_27 = 'trade2-fetch/2026-10-27.jsonl';
const DAY_28 = 'trade2-fetch/2026-10-28.jsonl';

const FileSchema = z.looseObject({ file: z.string(), found: z.number().optional() });
const ReportSchema = z.looseObject({
  mode: z.enum(['verify', 'repair']),
  exit: z.number(),
  files: z.array(FileSchema),
  refused: z.array(z.looseObject({ file: z.string(), error: z.unknown() })).optional(),
  incomplete: z.unknown().optional(),
  reason: z.string().nullable(),
});
type Report = z.infer<typeof ReportSchema>;

type Rebuilt = { readonly exit: number; readonly report: Report; readonly stdout: string };

const rebuild = async (
  run: {
    readonly mode: 'verify' | 'repair';
    readonly from: string | null;
    readonly dataDir: string;
  },
  extra: { readonly wall: Wall; readonly derivers?: readonly Deriver<DerivedRow>[] },
): Promise<Rebuilt> => {
  const out: string[] = [];
  const exit = await runRebuild({
    ...run,
    modules: [],
    clock: fakeClock(extra.wall),
    io: { stdout: (line) => out.push(line), stderr: () => undefined },
    ...(extra.derivers === undefined ? {} : { derivers: extra.derivers }),
  });
  const stdout = out.join('');
  expect(out).toHaveLength(1);
  const parsed = parseJson(stdout, ReportSchema, 'RebuildReport');
  if (!parsed.ok) {
    throw new Error(`report line refused: ${stdout}`);
  }
  return { exit, report: parsed.value, stdout };
};

const foundRows = (report: Report): number =>
  report.files.reduce((sum, file) => sum + (file.found ?? 0), 0);

describe('daemon rebuild', () => {
  const made: string[] = [];
  const opened: Store[] = [];

  const tempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'ew-daemon-rebuild-'));
    made.push(dir);
    return dir;
  };

  const open = async (dataDir: string, wall: Wall): Promise<Store> => {
    const store = await openDaemonStore({
      dataDir,
      clock: fakeClock(wall),
      modules: [],
      log: createStoreLog(),
    });
    if (!store.ok) {
      throw new Error(`open failed: ${store.error.reason} ${store.error.detail}`);
    }
    opened.push(store.value);
    return store.value;
  };

  const close = async (store: Store): Promise<void> => {
    opened.splice(opened.indexOf(store), 1);
    await store.close();
  };

  /** One fetch line, then a durable meta write: the writer's FIFO commits the line's rows first. */
  const appendFetch = async (store: Store, line: { id: string; rows: number; ts: number }) => {
    const appended = await store.archive.append(
      fetchRecord({ ...line, game: 'poe2' }),
      new AbortController().signal,
    );
    if (!appended.ok) {
      throw new Error(`append failed: ${appended.error.detail}`);
    }
    await store.meta.putDurable(`rebuild.${line.id}`, 'committed');
  };

  /** The backup's copy of the state file, as `<backup-dir>/poe2/state/state-poe2-<day>.db`. */
  const snapshot = async (dataDir: string, day: string): Promise<string> => {
    const folder = join(dataDir, 'backups', 'poe2', 'state');
    mkdirSync(folder, { recursive: true });
    const dest = join(folder, `state-poe2-${day}.db`);
    const copied = await snapshotStateFile({
      source: join(dataDir, 'state-poe2.db'),
      dest,
      signal: new AbortController().signal,
    });
    expect(copied.ok).toBe(true);
    return dest;
  };

  /** R31 with the daemon stopped: the copy over the state file, then its -wal and -shm deleted. */
  const restoreCopy = (dataDir: string, copy: string): void => {
    copyFileSync(copy, join(dataDir, 'state-poe2.db'));
    rmSync(join(dataDir, 'state-poe2.db-wal'), { force: true });
    rmSync(join(dataDir, 'state-poe2.db-shm'), { force: true });
  };

  afterEach(async () => {
    for (const store of opened.splice(0)) {
      await store.close();
    }
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('verify prints the report and exits 0 intact, 1 when a file differs and 2 when the state file is absent', async () => {
    const dataDir = tempDir();
    const wall = { ms: NOON_27 };
    const store = await open(dataDir, wall);
    await appendFetch(store, { id: 'ten', rows: 10, ts: NOON_27 });
    await close(store);
    const older = await snapshot(dataDir, '2026-10-27');
    const reopened = await open(dataDir, wall);
    await appendFetch(reopened, { id: 'four', rows: 4, ts: NOON_27 + 1 });
    await close(reopened);
    wall.ms = NOON_28;

    const intact = await rebuild({ mode: 'verify', from: null, dataDir }, { wall });
    expect(intact.exit).toBe(0);
    expect(intact.report).toEqual({
      mode: 'verify',
      exit: 0,
      // S12a R35: the second deriver (my_listing_asks) counts its own rows per file, none for a non-shop fetch.
      files: [
        { file: DAY_27, expected: 14, found: 14, state: 'ok' },
        { file: DAY_27, expected: 0, found: 0, state: 'ok' },
      ],
      reason: null,
    });

    const lost = tempDir();
    cpSync(dataDir, lost, { recursive: true });
    restoreCopy(lost, older);
    const differs = await rebuild({ mode: 'verify', from: null, dataDir: lost }, { wall });
    expect(differs.exit).toBe(1);
    expect(differs.report.files).toEqual([
      { file: DAY_27, expected: 14, found: 10, state: 'differs' },
      { file: DAY_27, expected: 0, found: 0, state: 'ok' },
    ]);

    const absent = await rebuild({ mode: 'verify', from: null, dataDir: tempDir() }, { wall });
    expect(absent.exit).toBe(2);
    expect(absent.report).toMatchObject({ mode: 'verify', exit: 2, files: [] });
    expect(absent.report.reason).not.toBeNull();
  });

  it('the restore procedure on a temp data folder from a snapshot one day older than the archive brings listing_snapshots back to the pre-loss count after the repair step', async () => {
    const dataDir = tempDir();
    const wall = { ms: NOON_27 };
    const daemon = await open(dataDir, wall);
    await appendFetch(daemon, { id: 'day-27', rows: 10, ts: NOON_27 });
    await close(daemon);
    const copy = await snapshot(dataDir, '2026-10-27');
    wall.ms = NOON_28;
    const restarted = await open(dataDir, wall);
    await appendFetch(restarted, { id: 'day-28', rows: 4, ts: NOON_28 });
    await close(restarted);
    const before = await rebuild({ mode: 'verify', from: null, dataDir }, { wall });
    expect(foundRows(before.report)).toBe(14);

    // Stop the daemon (done above), copy the verified snapshot over the state file, delete -wal and -shm.
    restoreCopy(dataDir, copy);
    const restored = await rebuild({ mode: 'verify', from: null, dataDir }, { wall });
    expect(foundRows(restored.report)).toBe(10);
    // daemon --rebuild repair --from <the snapshot's day>
    const repaired = await rebuild({ mode: 'repair', from: '2026-10-27', dataDir }, { wall });

    expect(repaired.exit).toBe(0);
    expect(repaired.report).toEqual({
      mode: 'repair',
      exit: 0,
      files: [
        { file: DAY_27, inserted: 0 },
        { file: DAY_28, inserted: 4 },
        { file: DAY_27, inserted: 0 },
        { file: DAY_28, inserted: 0 },
      ],
      refused: [],
      incomplete: null,
      reason: null,
    });
    const after = await rebuild({ mode: 'verify', from: null, dataDir }, { wall });
    expect(foundRows(after.report)).toBe(foundRows(before.report));
    // Start the daemon: the restored folder opens.
    await close(await open(dataDir, wall));
  });

  it('a test deriver whose row breaks a NOT NULL column makes one repair op fail with SQLITE_CONSTRAINT, it is reported, the other ops commit and repair exits 1', async () => {
    const [listings] = DERIVERS;
    if (listings === undefined) {
      throw new Error('no deriver');
    }
    const IdSchema = z.looseObject({ id: z.string() });
    const poisoned: Deriver<DerivedRow> = {
      ...listings,
      derive: (record, ref) => {
        const rows = listings.derive(record, ref);
        const id = IdSchema.safeParse(record);
        return id.success && id.data.id === 'b'
          ? rows.map((row) => ({ ...row, league: null }))
          : rows;
      },
    };
    const dataDir = tempDir();
    const wall = { ms: NOON_27 };
    const store = await open(dataDir, wall);
    const empty = await snapshot(dataDir, '2026-10-27');
    await appendFetch(store, { id: 'a', rows: 4, ts: NOON_27 });
    await appendFetch(store, { id: 'b', rows: 4, ts: NOON_27 + 1 });
    await appendFetch(store, { id: 'c', rows: 4, ts: NOON_27 + 2 });
    await close(store);
    restoreCopy(dataDir, empty);
    wall.ms = NOON_28;

    const repaired = await rebuild(
      { mode: 'repair', from: null, dataDir },
      { wall, derivers: [poisoned] },
    );

    expect(repaired.exit).toBe(1);
    expect(repaired.report.files).toEqual([{ file: DAY_27, inserted: 8 }]);
    expect(repaired.report.refused).toHaveLength(1);
    expect(repaired.report.refused?.[0]?.file).toBe(DAY_27);
    expect(JSON.stringify(repaired.report.refused?.[0]?.error)).toMatch(/SQLITE_CONSTRAINT/);
    expect(repaired.report.incomplete).toBeNull();
    // The refused op left its store-rejected line: verify counts its rows as expected-absent.
    const verified = await rebuild({ mode: 'verify', from: null, dataDir }, { wall });
    expect(verified.report.files).toEqual([
      { file: DAY_27, expected: 8, found: 8, state: 'ok' },
      { file: DAY_27, expected: 0, found: 0, state: 'ok' },
    ]);
  });

  it('an unfinished repair (an unreadable archive stream) reports incomplete and exits 2, never 0', async () => {
    const dataDir = tempDir();
    const wall = { ms: NOON_27 };
    const store = await open(dataDir, wall);
    await appendFetch(store, { id: 'a', rows: 4, ts: NOON_27 });
    await close(store);
    // A file where the stream folder belongs: listing it fails, so the run stops before any op.
    const stream = join(dataDir, 'archive', 'poe2', 'trade2-fetch');
    rmSync(stream, { recursive: true });
    writeFileSync(stream, 'not a folder');
    wall.ms = NOON_28;

    const repaired = await rebuild({ mode: 'repair', from: null, dataDir }, { wall });

    expect(repaired.exit).toBe(2);
    expect(repaired.report.exit).toBe(2);
    expect(repaired.report.incomplete).not.toBeNull();
  });
});
