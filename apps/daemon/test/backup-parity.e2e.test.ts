// @layer e2e. Backup parity (S9 R45, AC66): dist/ew-backup.exe and the store's snapshotStateFile on one quiescent temp data folder give copies equal in schema, user_version, page_size and rows; the byte comparison outside header bytes 92-99 is logged.
// eslint-disable-next-line no-restricted-imports -- the test copies dist/ and the exe into its own temp folders and reads both copies' bytes
import { copyFile, cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  loadScaledMs,
  readFixture,
  spawnTracked,
  testDaemonDist,
} from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import { checkIntegrity, snapshotStateFile } from '@exile-workbench/store';
import { dumpStateFile, seedStateFile } from '@exile-workbench/store/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ensureBackupExe } from '../../../scripts/cargo-legs.mjs';
import { createClock } from '../src/adapters/clock.ts';
import { MODULES } from '../src/modules.ts';
import { createStoreLog, openDaemonStore } from '../src/start/store.ts';
import { BACKUP_EXE } from '../tsdown.config.ts';

const DIST = testDaemonDist();
const BUILD_TIMEOUT_MS = 1_800_000;
const RUN_TIMEOUT_MS = loadScaledMs(60_000);
const ROWS_PER_TABLE = 3;
// sqlite.org fileformat2: offsets 92 (version-valid-for) and 96 (SQLITE_VERSION_NUMBER) name the writer's library.
const VERSION_FIELDS = { from: 92, to: 100 } as const;
const VERSION_NUMBER_AT = 96;

/** The SQLite release whose library last wrote the file, as `3.54.1`. */
const writerOf = (file: Buffer): string => {
  const number = file.readUInt32BE(VERSION_NUMBER_AT);
  return [Math.floor(number / 1_000_000), Math.floor(number / 1000) % 1000, number % 1000].join(
    '.',
  );
};

const SidesSchema = z.object({
  store: z.object({ sqlite: z.string() }),
  backup: z.object({ sqlite: z.string() }),
});

const differingBytes = (a: Buffer, b: Buffer): number => {
  let differ = Math.abs(a.length - b.length);
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    const inVersion = i >= VERSION_FIELDS.from && i < VERSION_FIELDS.to;
    if (!inVersion && a[i] !== b[i]) {
      differ += 1;
    }
  }
  return differ;
};

const runExe = async (
  exe: string,
  args: readonly string[],
): Promise<{ code: number | null; err: string }> =>
  new Promise((done, fail) => {
    const child = spawnTracked(exe, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    const err: string[] = [];
    child.stderr?.on('data', (chunk: Buffer) => err.push(chunk.toString('utf8')));
    child.once('error', fail);
    child.once('close', (code) => {
      done({ code, err: err.join('') });
    });
  });

describe('backup parity', () => {
  const folders: string[] = [];
  const state = { exe: '' };
  const tempFolder = async (prefix: string): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), prefix));
    folders.push(dir);
    return dir;
  };

  beforeAll(async () => {
    const exe = await ensureBackupExe({ build: true });
    if (exe.status !== 'FRESH' && exe.status !== 'BUILT') {
      const prefix = exe.status === 'DID-NOT-RUN' ? 'DID-NOT-RUN: ' : '';
      throw new Error(`${prefix}ensureBackupExe ${exe.status}: ${exe.detail.join(' | ')}`);
    }
    state.exe = exe.exe;
  }, BUILD_TIMEOUT_MS);

  afterAll(async () => {
    await Promise.all(
      folders.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })),
    );
  });

  it(
    'dist/ew-backup.exe and snapshotStateFile on one quiescent temp data folder give copies that pass checkIntegrity with equal schema, user_version, page_size and rows, and the byte comparison outside header bytes 92-99 is logged',
    async () => {
      const dist = join(await tempFolder('ew-parity-dist-'), 'dist');
      await cp(DIST, dist, { recursive: true });
      const exe = join(dist, BACKUP_EXE);
      await copyFile(state.exe, exe);
      const dataDir = await tempFolder('ew-parity-data-');
      const opened = await openDaemonStore({
        dataDir,
        clock: createClock(),
        modules: MODULES,
        log: createStoreLog(),
      });
      expect(opened.ok).toBe(true);
      if (opened.ok) {
        await opened.value.close();
      }
      const source = join(dataDir, 'state-poe2.db');
      expect(seedStateFile(source, ROWS_PER_TABLE).length).toBeGreaterThan(0);

      const backupDir = join(await tempFolder('ew-parity-backup-'), 'backups');
      const ran = await runExe(exe, [
        '--data-dir',
        dataDir,
        '--backup-dir',
        backupDir,
        '--game',
        'poe2',
      ]);
      expect(ran.code, ran.err).toBe(0);
      const stateDir = join(backupDir, 'poe2', 'state');
      const rustCopies = (await readdir(stateDir)).filter((name) => name.endsWith('.db'));
      expect(rustCopies).toHaveLength(1);
      const rustCopy = join(stateDir, String(rustCopies[0]));
      const tsCopy = join(await tempFolder('ew-parity-ts-'), 'state-poe2-ts.db');
      const snapped = await snapshotStateFile({
        source,
        dest: tsCopy,
        signal: new AbortController().signal,
      });
      expect(snapped.ok).toBe(true);

      expect(await checkIntegrity(rustCopy)).toEqual({ ok: true, value: true });
      expect(await checkIntegrity(tsCopy)).toEqual({ ok: true, value: true });
      const rust = dumpStateFile(rustCopy);
      const ts = dumpStateFile(tsCopy);
      expect(Object.keys(ts.rows).length).toBeGreaterThan(0);
      for (const [table, rows] of Object.entries(ts.rows)) {
        expect(rows.length, table).toBeGreaterThanOrEqual(ROWS_PER_TABLE);
      }
      expect(rust).toEqual(ts);

      const rustBytes = await readFile(rustCopy);
      const tsBytes = await readFile(tsCopy);
      // S9 R41: each side's copy names the SQLite the fixture records for it.
      const sides = parseJson(
        readFixture('packages/contracts/fixtures/backup/sqlite.json'),
        SidesSchema,
        'sqlite.json',
      );
      expect(sides).toMatchObject({
        ok: true,
        value: { store: { sqlite: writerOf(tsBytes) }, backup: { sqlite: writerOf(rustBytes) } },
      });

      const differ = differingBytes(rustBytes, tsBytes);
      const verdict = differ === 0 ? 'byte-equal' : `${String(differ)} bytes differ`;
      process.stdout.write(
        `backup parity: ${verdict} outside header bytes 92-99, SQLite ${writerOf(rustBytes)} and ${writerOf(tsBytes)}\n`,
      );
    },
    RUN_TIMEOUT_MS,
  );
});
