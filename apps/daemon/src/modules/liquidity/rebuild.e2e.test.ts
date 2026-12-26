// @layer e2e. S13 AC18: `--rebuild liquidity` while a real child holds daemon.lock exits 2 store.locked with the state
// file unchanged, and a rebuild op that throws mid-transaction leaves generation 1 current.
// eslint-disable-next-line no-restricted-imports -- the test builds and reads its own temp data folder (S13 constraints: AC18)
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
// eslint-disable-next-line no-restricted-imports -- the test clock fires its short timers on a real macrotask
import { setImmediate as onMacrotask } from 'node:timers';
import { afterEach, describe, expect, it } from 'vitest';
import { loadScaledMs, spawnTracked } from '@exile-workbench/config/testing';
import {
  itemHash,
  LeagueIdSchema,
  parseJson,
  PRICE_RUN_VERSION,
  type Game,
} from '@exile-workbench/contracts';
import type { AskRecord, ParseRun, Store } from '@exile-workbench/store';
import { z } from 'zod';
import type { Clock } from '../../adapters/clock.ts';
import { createStoreLog, openDaemonStore } from '../../start/store.ts';
import { parseRun, STORE_LEARNER } from './parse-run.ts';
import { runLiquidityRebuild } from './rebuild.ts';

type ChildProcess = ReturnType<typeof spawnTracked>;

const HOLDER = fileURLToPath(
  new URL('../../../../../packages/store/testing/lock-holder.ts', import.meta.url),
);
const MAIN = fileURLToPath(new URL('../../main.ts', import.meta.url));
const DAEMON_DIR = fileURLToPath(new URL('../../../', import.meta.url));
const NOON = Date.UTC(2026, 9, 30, 12, 0, 0);
const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const HELD_TIMER_MS = 1000;
const TEST_TIMEOUT_MS = loadScaledMs(30_000);

const fakeClock = (): Clock => {
  const mono = { ms: 0 };
  const sleep = async (ms: number): Promise<void> => {
    if (ms >= HELD_TIMER_MS) {
      return new Promise<void>(() => undefined);
    }
    mono.ms += ms;
    return new Promise<void>((resolve) => {
      onMacrotask(resolve);
    });
  };
  return {
    nowMs: () => NOON,
    monoMs: () => mono.ms,
    sleep,
    setTimer: (ms, fn) => {
      const timer = { live: true };
      sleep(ms)
        .then(() => {
          if (timer.live) {
            fn();
          }
        })
        .catch(() => undefined);
      return () => {
        timer.live = false;
      };
    },
    random: () => 0,
    runId: () => '0'.repeat(32),
  };
};

type Holder = {
  readonly child: ChildProcess;
  readonly held: Promise<void>;
  readonly exited: Promise<void>;
};

const hold = (dataDir: string): Holder => {
  const child = spawnTracked(process.execPath, [HOLDER, 'hold', dataDir], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const out: string[] = [];
  const exited = new Promise<void>((resolve) => {
    child.once('close', () => {
      resolve();
    });
  });
  const held = new Promise<void>((resolve, reject) => {
    child.once('error', reject);
    exited.then(() => {
      reject(new Error('holder exited before held'));
    }, reject);
    child.stdout?.on('data', (chunk: Buffer) => {
      out.push(chunk.toString('utf8'));
      if (out.join('').includes('held\n')) {
        resolve();
      }
    });
  });
  return { child, held, exited };
};

/** One asked ring of `league`, its one rung tripled. */
const ring = (n: number, league: typeof LEAGUE): AskRecord => ({
  kind: 'run',
  rulesV: null,
  ownKey: null,
  ts: NOON + n,
  runId: `run-${String(n)}`,
  replayOf: null,
  league,
  origin: 'panel',
  itemHash: itemHash(`Ring ${String(n)}`),
  itemText: `Ring ${String(n)}`,
  rung0Hash: 'r0',
  category: 'Ring',
  status: 'ok',
  answer: JSON.stringify({
    rungs: [{ droppedId: 'a', droppedText: 'a', totalBefore: 1, totalAfter: 3 }],
  }),
  answerV: PRICE_RUN_VERSION,
  refusal: null,
  searches: 1,
  fetches: 1,
});

const open = async (dataDir: string, game: Game = 'poe2'): Promise<Store> => {
  const opened = await openDaemonStore({
    dataDir,
    game,
    clock: fakeClock(),
    modules: [],
    log: createStoreLog(),
    tailRepair: false,
  });
  if (!opened.ok) {
    throw new Error(`${opened.error.reason}: ${opened.error.detail}`);
  }
  return opened.value;
};

/** `node src/main.ts --rebuild liquidity ...` to its end: its exit code and its one report line. */
const runMain = async (children: Holder[], args: readonly string[]) => {
  const child = spawnTracked(process.execPath, [MAIN, '--rebuild', 'liquidity', ...args], {
    cwd: DAEMON_DIR,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const out: string[] = [];
  child.stdout?.on('data', (chunk: Buffer) => out.push(chunk.toString('utf8')));
  const code = new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  children.push({ child, held: Promise.resolve(), exited: code.then(() => undefined) });
  const exit = await code;
  const report = parseJson(out.join(''), z.record(z.string(), z.unknown()), 'RebuildReport');
  return { exit, report: report.ok ? report.value : out.join('') };
};

describe('rebuild liquidity', () => {
  const made: string[] = [];
  const children: Holder[] = [];

  afterEach(async () => {
    for (const holder of children.splice(0)) {
      holder.child.kill('SIGKILL');
      await holder.exited;
    }
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it(
    "while a child holds daemon.lock it exits 2 store.locked with the state file's bytes unchanged, and a rebuild op that throws mid-transaction leaves generation 1 current",
    async () => {
      const dataDir = mkdtempSync(join(tmpdir(), 'ew-liquidity-rebuild-e2e-'));
      made.push(dataDir);
      const created = await open(dataDir);
      for (let n = 1; n <= 4; n += 1) {
        await created.pricing.recordAsk(ring(n, LEAGUE));
      }
      await created.close();
      const state = join(dataDir, 'state-poe2.db');
      const bytesBefore = readFileSync(state);

      const holder = hold(dataDir);
      children.push(holder);
      await holder.held;
      const out: string[] = [];
      const exit = await runLiquidityRebuild({
        dataDir,
        clock: fakeClock(),
        modules: [],
        io: { stdout: (line) => out.push(line), stderr: () => undefined },
      });
      expect(exit).toBe(2);
      expect(out).toHaveLength(1);
      expect(out[0]).toMatch(
        /"reason":"store-locked: [^"]*daemon\.lock is held by another process/,
      );
      expect(readFileSync(state)).toEqual(bytesBefore);
      holder.child.kill('SIGKILL');
      await holder.exited;
      children.splice(0);

      // The op throws at the third run (outside a run's learning, which G1 would consume): the transaction rolls back.
      const store = await open(dataDir);
      let seen = 0;
      const throwing: ParseRun = (row) => {
        seen += 1;
        if (seen === 3) {
          throw new Error('killed mid-transaction');
        }
        return parseRun(row);
      };
      const answer = await store.liquidity.rebuild({ learner: STORE_LEARNER, parseRun: throwing });
      expect(answer).toMatchObject({ ok: false, error: { kind: 'op' } });
      expect(store.liquidity.progress()).toEqual({
        ok: true,
        value: { gen: 1, lastCheckId: 0, unreadable: 0 },
      });
      await store.close();
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "S30 R5: main.ts --rebuild liquidity --game poe1 rebuilds state-poe1.db from its runs and leaves PoE2's bytes unchanged",
    async () => {
      const dataDir = mkdtempSync(join(tmpdir(), 'ew-liquidity-rebuild-main-'));
      made.push(dataDir);
      for (const game of ['poe1', 'poe2'] as const) {
        const store = await open(dataDir, game);
        await store.pricing.recordAsk(ring(1, LEAGUE));
        await store.close();
      }
      const poe2 = join(dataDir, 'state-poe2.db');
      const before = readFileSync(poe2);
      const ran = await runMain(children, ['--game', 'poe1', '--data-dir', dataDir]);
      expect(ran).toMatchObject({
        exit: 0,
        report: { mode: 'liquidity', game: 'poe1', exit: 0, gen: 2, runs: { learned: 1 } },
      });
      expect(readFileSync(poe2).equals(before)).toBe(true);
      const rebuilt = await open(dataDir, 'poe1');
      expect(rebuilt.liquidity.progress()).toMatchObject({ ok: true, value: { gen: 2 } });
      await rebuilt.close();
    },
    TEST_TIMEOUT_MS,
  );
});
