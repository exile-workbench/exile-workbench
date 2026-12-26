// @layer e2e. daemon.lock across real processes (S5 R2, AC3-AC5): a held lock refuses a second process for at least 10 s, a killed holder frees it, a bad lock file is moved aside.
// eslint-disable-next-line no-restricted-imports -- the test builds and reads its own temp data folder (S5 constraints: AC3-AC5)
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadScaledMs, spawnTracked } from '@exile-workbench/config/testing';
import { afterAll, describe, it } from 'vitest';

type ChildProcess = ReturnType<typeof spawnTracked>;

const HOLDER = fileURLToPath(new URL('../testing/lock-holder.ts', import.meta.url));
// S5 R2's window, unscaled. The margin and the test timeout scale with the gate's load factor.
const LOCK_TIMEOUT_MS = 10_000;
const LOAD_MARGIN_MS = loadScaledMs(5000);
const KILL_AFTER_MS = 2000;
const EXIT_LOCKED = 3;
const TEST_TIMEOUT_MS = loadScaledMs(30_000);
const STATE_BYTES = Buffer.from('state file bytes the second process must not touch');
const BAD_BYTES = Buffer.from('not a database, written by hand\n');

type Run = {
  readonly child: ChildProcess;
  readonly out: string[];
  readonly err: string[];
  readonly exited: Promise<number | null>;
};

const start = (mode: 'hold' | 'open' | 'open-hurried', dataDir: string): Run => {
  const child = spawnTracked(process.execPath, [HOLDER, mode, dataDir], {
    stdio: ['ignore', 'pipe', 'pipe'],
    // Tests run side by side: the child check after one of them would end the holders of the others.
    life: 'driver',
  });
  const out: string[] = [];
  const err: string[] = [];
  child.stdout?.on('data', (chunk: Buffer) => out.push(chunk.toString('utf8')));
  child.stderr?.on('data', (chunk: Buffer) => err.push(chunk.toString('utf8')));
  const exited = new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  return { child, out, err, exited };
};

/** Resolves once the child printed `line` on its own stdout line, rejects if it exits first. */
const printed = async (run: Run, line: string): Promise<void> =>
  new Promise((resolve, reject) => {
    const check = (): void => {
      if (run.out.join('').split('\n').includes(line)) {
        resolve();
      }
    };
    run.child.stdout?.on('data', check);
    check();
    run.exited.then((code) => {
      reject(new Error(`child exit ${String(code)} before ${line}: ${run.err.join('')}`));
    }, reject);
  });

const held = async (run: Run): Promise<void> => printed(run, 'held');

/** The `open` child's last stdout line: the outcome code and the ms it waited on its own clock. */
const outcome = (run: Run): { readonly code: string; readonly waitedMs: number } => {
  const last = run.out.join('').trim().split('\n').at(-1) ?? '';
  const [code = '', waited = 'NaN'] = last.split(' ');
  return { code, waitedMs: Number(waited) };
};

const delay = async (ms: number): Promise<void> =>
  new Promise((resolve) => {
    // eslint-disable-next-line no-restricted-globals -- AC4 kills the holder about 2 s into the open child's retry window
    setTimeout(resolve, ms);
  });

// Kept at this level for the file lock between processes, and a killed holder.
describe.concurrent('lock', () => {
  const folders: string[] = [];
  const runs: Run[] = [];
  afterAll(async () => {
    for (const run of runs.splice(0)) {
      if (run.child.exitCode === null && run.child.signalCode === null) {
        run.child.kill('SIGKILL');
        await run.exited;
      }
    }
    await Promise.all(
      folders.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })),
    );
  });

  const tempDir = async (): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), 'ew-store-lock-e2e-'));
    folders.push(dir);
    return dir;
  };

  const track = (run: Run): Run => {
    runs.push(run);
    return run;
  };

  it(
    'a second process exits store.locked at least 10 s later with no write to the state file',
    async ({ expect }) => {
      const dataDir = await tempDir();
      const statePath = join(dataDir, 'state-poe2.db');
      await writeFile(statePath, STATE_BYTES);
      const holder = track(start('hold', dataDir));
      await held(holder);

      const second = track(start('open-hurried', dataDir));
      const code = await second.exited;
      const { code: result, waitedMs } = outcome(second);

      expect(code).toBe(EXIT_LOCKED);
      expect(result).toBe('store.locked');
      // The second process's own clock, which runs 20 times faster than the wall's.
      expect(waitedMs).toBeGreaterThanOrEqual(LOCK_TIMEOUT_MS);
      expect(await readFile(statePath)).toEqual(STATE_BYTES);
      expect(holder.child.exitCode).toBeNull();
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a killed holder frees the lock inside the 10000 ms retry',
    async ({ expect }) => {
      const dataDir = await tempDir();
      const holder = track(start('hold', dataDir));
      await held(holder);

      const second = track(start('open', dataDir));
      // The kill must land inside the retry: before the child's first try it would just take a free lock.
      await printed(second, 'busy');
      await delay(KILL_AFTER_MS);
      expect(second.child.exitCode).toBeNull();
      holder.child.kill('SIGKILL');
      await holder.exited;
      const code = await second.exited;
      const { code: result, waitedMs } = outcome(second);

      expect(code).toBe(0);
      expect(result).toBe('locked');
      // S5 R2's 10000 ms window plus a load margin: the second process's own wait includes its retry
      // ticks and the kill's delivery, which stretch on a loaded machine while the lock logic is right.
      expect(waitedMs).toBeLessThan(LOCK_TIMEOUT_MS + LOAD_MARGIN_MS);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a daemon.lock holding non-database bytes is renamed to daemon.lock.bad-<ts> and the lock is acquired',
    async ({ expect }) => {
      const dataDir = await tempDir();
      await writeFile(join(dataDir, 'daemon.lock'), BAD_BYTES);

      const opened = track(start('open', dataDir));
      const code = await opened.exited;

      expect(code).toBe(0);
      expect(outcome(opened).code).toBe('locked');
      const names = await readdir(dataDir);
      const bad = names.filter((name) => /^daemon\.lock\.bad-\d+$/u.test(name));
      expect(bad).toHaveLength(1);
      expect(await readFile(join(dataDir, bad[0] ?? ''))).toEqual(BAD_BYTES);
      expect(names).toContain('daemon.lock');
      const fresh = await readFile(join(dataDir, 'daemon.lock'));
      expect(fresh.subarray(0, 16).toString('latin1')).toBe('SQLite format 3\0');
    },
    TEST_TIMEOUT_MS,
  );
});
