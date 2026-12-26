// @layer module. S13 R14, AC10: the drain composed in the daemon over a temp data folder: runMain with MODULES, the
// day log read back. AC14 lives in compose-learning.test.ts (a module imports only types from another).
// eslint-disable-next-line no-restricted-imports -- the test builds and removes its own temp data folders and reads their day logs
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
// eslint-disable-next-line no-restricted-imports -- the test polls the day log and the store on real macrotasks
import { setImmediate as onMacrotask, setTimeout as delay } from 'node:timers/promises';
import { LOOPBACK_TIMEOUT_MS, loopbackFetch } from '@exile-workbench/config/testing';
import { itemHash, LeagueIdSchema, parseJson, PRICE_RUN_VERSION } from '@exile-workbench/contracts';
import type { AskRecord, Store } from '@exile-workbench/store';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Clock } from '../../adapters/clock.ts';
import { runMain } from '../../compose.ts';
import { MODULES } from '../../modules.ts';
import { createStoreLog, openDaemonStore } from '../../start/store.ts';

const SRC = fileURLToPath(new URL('../../', import.meta.url));
const READY = /daemon\.ready: 127\.0\.0\.1:(\d+)/;
const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const NOW_MS = 1_800_000_000_000;
// Two daemon starts over a fresh store and a 120-row drain, under gate load.
const TEST_TIMEOUT_MS = 60_000;
const WAIT_MS = 30_000;

const clock = {
  nowMs: () => NOW_MS,
  monoMs: () => 0,
  sleep: async () => onMacrotask(),
  setTimer: () => () => undefined,
  random: () => 0,
  runId: () => 'c'.repeat(32),
} as const satisfies Clock;

/** An M1 run row: one rung that dropped a stat. */
const m1Ask = (n: number): AskRecord => ({
  kind: 'run',
  rulesV: null,
  ownKey: null,
  ts: NOW_MS - 100_000 + n,
  runId: `run-${String(n)}`,
  replayOf: null,
  league: LEAGUE,
  origin: 'panel',
  itemHash: itemHash(`Ring ${String(n)}`),
  itemText: `Ring ${String(n)}`,
  rung0Hash: `r0-${String(n)}`,
  category: 'Ring',
  status: 'ok',
  answer: JSON.stringify({
    listings: [],
    rungs: [
      {
        droppedId: `explicit.stat_${String(n % 7)}`,
        droppedText: 'x',
        totalBefore: 1,
        totalAfter: 4,
      },
    ],
  }),
  answerV: PRICE_RUN_VERSION,
  refusal: null,
  searches: 1,
  fetches: 1,
});

const openStore = async (dataDir: string): Promise<Store> => {
  const opened = await openDaemonStore({
    dataDir,
    clock,
    modules: [],
    log: createStoreLog(),
    tailRepair: false,
  });
  if (!opened.ok) {
    throw new Error(`${opened.error.reason}: ${opened.error.detail}`);
  }
  return opened.value;
};

/** Polls `read` on real macrotasks until it holds, bounded. */
const waitFor = async <T>(read: () => Promise<T | null> | T | null): Promise<T> => {
  for (let waited = 0; waited < WAIT_MS; waited += 25) {
    const value = await read();
    if (value !== null) {
      return value;
    }
    await delay(25);
  }
  throw new Error('the awaited state never came');
};

const LogLineSchema = z.looseObject({
  msg: z.string().optional(),
  event: z.string().optional(),
  read: z.number().optional(),
});
type LogLine = z.infer<typeof LogLineSchema>;

const parseLine = (line: string): LogLine => {
  const parsed = parseJson(line, LogLineSchema, 'LogLine');
  if (!parsed.ok) {
    throw new Error(`a day log line does not parse: ${line}`);
  }
  return parsed.value;
};

const logLines = async (dataDir: string): Promise<LogLine[]> => {
  const dir = join(dataDir, 'logs');
  const files = (await readdir(dir))
    .filter((name) => name.endsWith('.jsonl'))
    .toSorted((a, b) => (a < b ? -1 : 1));
  const texts = await Promise.all(files.map(async (file) => readFile(join(dir, file), 'utf8')));
  return texts
    .flatMap((text) => text.split('\n'))
    .filter((line) => line !== '')
    .map(parseLine);
};

type Daemon = { readonly port: number; readonly token: string; readonly exited: Promise<number> };

const startDaemon = async (dataDir: string): Promise<Daemon> => {
  const out: string[] = [];
  const port = Promise.withResolvers<number>();
  const exited = runMain({
    argv: ['--data-dir', dataDir, '--port', '0'],
    localAppData: undefined,
    mainDir: SRC,
    hubDir: 'ew-test-no-hub',
    modules: MODULES,
    build: { version: '0.0.0', revision: 'test' },
    trade: {
      transports: [],
    },
    http: async () => Promise.reject(new Error('no network in tests')),
    gameData: { dir: SRC, bundleUrl: new URL('../../no-ee2-core.mjs', import.meta.url) },
    io: {
      stdout: (text) => {
        out.push(text);
        const found = READY.exec(out.join(''))?.[1];
        if (found !== undefined) {
          port.resolve(Number(found));
        }
      },
      stderr: () => undefined,
    },
  });
  exited.then(
    (code) => {
      port.reject(new Error(`daemon exited ${String(code)} before ready`));
    },
    (error: unknown) => {
      port.reject(error);
    },
  );
  const bound = await port.promise;
  return { port: bound, token: await readFile(join(dataDir, 'daemon-token'), 'ascii'), exited };
};

const shutdown = async (daemon: Daemon): Promise<number> => {
  await loopbackFetch(daemon.port, `/shutdown`, {
    signal: AbortSignal.timeout(LOOPBACK_TIMEOUT_MS),
    method: 'POST',
    headers: { 'x-apt-token': daemon.token },
  });
  return daemon.exited;
};

/** The drain lines logged after the last ready line, once one of them read a short chunk. */
const drainedAfterReady = async (dataDir: string): Promise<{ lines: LogLine[]; readyAt: number }> =>
  waitFor(async () => {
    const lines = await logLines(dataDir);
    const readyAt = lines.findLastIndex((line) => line.msg === 'ready');
    const drained = lines.slice(readyAt + 1).filter((line) => line.event === 'liquidity.drained');
    return readyAt >= 0 && drained.some((line) => (line.read ?? 50) < 50)
      ? { lines, readyAt }
      : null;
  });

describe('learning end to end', () => {
  const dirs: string[] = [];
  const closers: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const close of closers.splice(0).toReversed()) {
      await close();
    }
    for (const dir of dirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });
  const freshDir = async (): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), 'ew-liquidity-learning-'));
    dirs.push(dir);
    return dir;
  };

  it(
    'with 120 M1 run rows and no liquidity_runs row the first drain after ready consumes all 120 in id order in calls of at most 50, ready is logged first, and a second drain reads 0 rows',
    async () => {
      const dataDir = await freshDir();
      const seeded = await openStore(dataDir);
      const ids: number[] = [];
      for (let n = 1; n <= 120; n += 1) {
        const written = await seeded.pricing.recordAsk(m1Ask(n));
        if (!written.ok) {
          throw new Error(written.error.detail);
        }
        ids.push(written.value.rowId);
      }
      const before = seeded.liquidity.progress();
      await seeded.close();
      expect(before.ok ? before.value.lastCheckId : null).toBe(0);

      const first = await startDaemon(dataDir);
      const drained = await drainedAfterReady(dataDir);
      expect(await shutdown(first)).toBe(0);

      const firstDrain = drained.lines.filter((line) => line.event === 'liquidity.drained');
      // Ready is logged before any drain line, and the chunks are keyset reads of at most 50.
      expect(drained.lines.findIndex((line) => line.msg === 'ready')).toBeLessThan(
        drained.lines.findIndex((line) => line.event === 'liquidity.drained'),
      );
      expect(firstDrain.map((line) => line.read)).toEqual([50, 50, 20]);
      const consumed = firstDrain.reduce(
        (sum, line) =>
          sum +
          Number(line['learned'] ?? 0) +
          Number(line['skipped'] ?? 0) +
          Number(line['unreadable'] ?? 0) +
          Number(line['givenUp'] ?? 0),
        0,
      );
      expect(consumed).toBe(120);

      // The position is the last id: every row consumed, in id order (the drain advances past each row it consumed).
      const reopened = await openStore(dataDir);
      const after = reopened.liquidity.progress();
      await reopened.close();
      expect(after.ok ? after.value.lastCheckId : null).toBe(Math.max(...ids));

      const second = await startDaemon(dataDir);
      const again = await drainedAfterReady(dataDir);
      expect(await shutdown(second)).toBe(0);
      expect(
        again.lines
          .slice(again.readyAt + 1)
          .filter((line) => line.event === 'liquidity.drained')
          .map((line) => line.read),
      ).toEqual([0]);
    },
    TEST_TIMEOUT_MS,
  );
});
