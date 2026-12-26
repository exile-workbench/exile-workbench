// @layer e2e. The backup exe (S9 R46, AC44): ensureBackupExe builds or finds native/target/release/ew-backup.exe fresh, and the exe copied beside a dist/ copy backs up a temp data folder to exit 0 with progress m/m. Neither native program needs a C runtime DLL (S38 R5a).
// eslint-disable-next-line no-restricted-imports -- the test copies dist/ and the exe into its own temp folders and lists the backup it made
import { copyFile, cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { loadScaledMs, spawnTracked, testDaemonDist } from '@exile-workbench/config/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ensureBackupExe, NATIVE_EXES } from '../../../scripts/cargo-legs.mjs';
import { importsOf } from '../../../scripts/pack/imports.mjs';
import { createClock } from '../src/adapters/clock.ts';
import { MODULES } from '../src/modules.ts';
import { createStoreLog, openDaemonStore } from '../src/start/store.ts';
import { BACKUP_EXE } from '../tsdown.config.ts';

const DIST = testDaemonDist();
// One release build at most per S9 run (it happens here, the parity test then finds the exe fresh).
const BUILD_TIMEOUT_MS = 1_800_000;
const RUN_TIMEOUT_MS = loadScaledMs(60_000);
const SNAPSHOT_NAME = /^state-poe2-\d{4}-\d{2}-\d{2}\.db$/u;
// S9 R44's stdout line: `progress n/m`.
const PROGRESS = /^progress (\d+)\/(\d+)$/u;

const progressOf = (line: string): { readonly n: number; readonly m: number } | null => {
  const match = PROGRESS.exec(line);
  return match === null ? null : { n: Number(match[1]), m: Number(match[2]) };
};

type ChildRun = {
  readonly code: number | null;
  readonly signal: string | null;
  readonly error: string | undefined;
  readonly stdout: string;
  readonly stderr: string;
};

/** One child to its end, windowless (spawnTracked); a spawn error comes back in `error`. */
const runChild = async (cmd: string, args: readonly string[], cwd: string): Promise<ChildRun> =>
  new Promise((done) => {
    const child = spawnTracked(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    const out: string[] = [];
    const err: string[] = [];
    const state: { error: string | undefined } = { error: undefined };
    child.stdout?.on('data', (chunk: Buffer) => out.push(chunk.toString('utf8')));
    child.stderr?.on('data', (chunk: Buffer) => err.push(chunk.toString('utf8')));
    child.once('error', (error) => {
      state.error = `spawn failed: ${error.message}`;
    });
    child.once('close', (code, signal) => {
      done({ code, signal, error: state.error, stdout: out.join(''), stderr: err.join('') });
    });
  });

describe('backup exe', () => {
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

  it.each(NATIVE_EXES)(
    'S38 R5a: %s carries its C runtime, so it starts on a clean PC',
    async (name) => {
      const imports = importsOf(await readFile(join(dirname(state.exe), name)));
      // The reader is not blind: every Windows program imports kernel32.
      expect(imports.map((dll) => dll.toLowerCase())).toContain('kernel32.dll');
      expect(
        imports.filter((dll) => /^(?:vcruntime|msvcp|ucrt|api-ms-win-crt)/iu.test(dll)),
      ).toEqual([]);
    },
  );

  it(
    'the exe ensureBackupExe builds or finds fresh, copied beside a dist copy, backs up a temp data folder to exit 0 with progress m/m',
    async () => {
      const dist = join(await tempFolder('ew-exe-dist-'), 'dist');
      await cp(DIST, dist, { recursive: true });
      const exe = join(dist, BACKUP_EXE);
      await copyFile(state.exe, exe);
      const dataDir = await tempFolder('ew-exe-data-');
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
      const backupDir = join(await tempFolder('ew-exe-backup-'), 'backups');

      const run = await runChild(
        exe,
        ['--data-dir', dataDir, '--backup-dir', backupDir, '--game', 'poe2'],
        dist,
      );

      expect(run.code, `${run.error ?? ''}\n${run.stderr}`).toBe(0);
      const progress = run.stdout
        .split(/\r?\n/u)
        .filter((line) => line !== '')
        .map(progressOf);
      expect(progress.length).toBeGreaterThan(0);
      expect(progress).not.toContain(null);
      const last = progress.at(-1);
      expect(last?.n).toBe(last?.m);
      expect(last?.m).toBeGreaterThan(0);
      const copies = await readdir(join(backupDir, 'poe2', 'state'));
      expect(copies.filter((name) => SNAPSHOT_NAME.test(name))).toHaveLength(1);
    },
    RUN_TIMEOUT_MS,
  );
});
