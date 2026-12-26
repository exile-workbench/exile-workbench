// @layer module. S30 R5, AC6: `daemon --rebuild liquidity --game poe1` over temp data folders written by openDaemonStore: the PoE1 file alone is rebuilt, and an absent --game rebuilds PoE2's.
// eslint-disable-next-line no-restricted-imports -- the test builds temp data folders and reads which state files a rebuild made or changed (S30 AC6)
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// eslint-disable-next-line no-restricted-imports -- the test clock fires its short timers on a real macrotask
import { setImmediate as onMacrotask } from 'node:timers';
import { describe, expect, it, onTestFinished } from 'vitest';
import { z } from 'zod';
import {
  itemHash,
  LeagueIdSchema,
  parseJson,
  PRICE_RUN_VERSION,
  type Game,
} from '@exile-workbench/contracts';
import type { AskRecord, Store } from '@exile-workbench/store';
import type { Clock } from '../../adapters/clock.ts';
import { parseRebuildFlags } from '../../start/flags.ts';
import { createStoreLog, openDaemonStore } from '../../start/store.ts';
import { runLiquidityRebuild } from './rebuild.ts';

const NOON = Date.UTC(2026, 10, 30, 12, 0, 0);
const LEAGUES = {
  poe1: LeagueIdSchema.parse('Mercenaries'),
  poe2: LeagueIdSchema.parse('Dawn'),
} as const;
const HELD_TIMER_MS = 1000;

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
    setTimer: () => () => undefined,
    random: () => 0,
    runId: () => '0'.repeat(32),
  };
};

/** A run of `game` whose one rung multiplied the market by `ratio` (totals 1 to 2 * ratio - 1). */
const ask = (game: Game, ratio: number): AskRecord => ({
  kind: 'run',
  rulesV: null,
  ownKey: null,
  ts: NOON - 1000,
  runId: `run-${game}`,
  replayOf: null,
  league: LEAGUES[game],
  origin: 'panel',
  itemHash: itemHash(`Ring ${game}`),
  itemText: `Ring ${game}`,
  rung0Hash: 'r0',
  category: 'Ring',
  status: 'ok',
  answer: JSON.stringify({
    listings: [],
    rungs: [{ droppedId: 'a', droppedText: 'a', totalBefore: 1, totalAfter: 2 * ratio - 1 }],
  }),
  answerV: PRICE_RUN_VERSION,
  refusal: null,
  searches: 1,
  fetches: 1,
});

const open = async (dataDir: string, game: Game): Promise<Store> => {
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

const tempDataDir = (): string => {
  const dataDir = mkdtempSync(join(tmpdir(), 'ew-liquidity-rebuild-poe1-'));
  onTestFinished(() => {
    rmSync(dataDir, { recursive: true, force: true });
  });
  return dataDir;
};

const seed = async (dataDir: string, game: Game, ratio: number): Promise<void> => {
  const store = await open(dataDir, game);
  const written = await store.pricing.recordAsk(ask(game, ratio));
  await store.close();
  expect(written.ok).toBe(true);
};

/** The command line as main.ts runs it: parsed, then handed whole to the liquidity rebuild. */
const rebuild = async (dataDir: string, argv: readonly string[]) => {
  const flags = parseRebuildFlags({
    argv: ['--rebuild', 'liquidity', ...argv, '--data-dir', dataDir],
    localAppData: undefined,
    repoRoot: 'C:\\repo',
    fs: { realPath: (path) => path, identity: () => null },
  });
  if (!flags.ok) {
    throw new Error(flags.error.detail);
  }
  const out: string[] = [];
  const exit = await runLiquidityRebuild({
    ...flags.value,
    clock: fakeClock(),
    modules: [],
    io: { stdout: (line) => out.push(line), stderr: () => undefined },
  });
  const report = parseJson(out[0] ?? '{}', z.record(z.string(), z.unknown()), 'RebuildReport');
  return { exit, lines: out.length, report: report.ok ? report.value : null };
};

const learnedOf = async (dataDir: string, game: Game) => {
  const store = await open(dataDir, game);
  try {
    const progress = store.liquidity.progress();
    return {
      view: store.liquidity.view(LEAGUES[game], 'Ring'),
      gen: progress.ok ? progress.value.gen : progress.error,
    };
  } finally {
    await store.close();
  }
};

const viewAt = (ratio: number) => ({
  ok: true,
  value: new Map([['a', { ewma: ratio, samples: 1 }]]),
});
const EMPTY = { view: { ok: true, value: new Map() }, gen: 1 } as const;

describe('liquidity rebuild poe1', () => {
  it('with the daemon stopped on a fixture PoE1 data folder --rebuild liquidity --game poe1 rebuilds mod_liquidity from the PoE1 samples, never opens state-poe2.db, and exits 0, and with --game absent rebuilds PoE2 as today', async () => {
    const alone = tempDataDir();
    await seed(alone, 'poe1', 3);
    const first = await rebuild(alone, ['--game', 'poe1']);
    expect([first.exit, first.lines]).toEqual([0, 1]);
    expect(first.report).toMatchObject({
      mode: 'liquidity',
      game: 'poe1',
      exit: 0,
      gen: 2,
      runs: { learned: 1, skipped: 0, unreadable: 0 },
    });
    expect(existsSync(join(alone, 'state-poe2.db'))).toBe(false);
    expect(await learnedOf(alone, 'poe1')).toEqual({ view: viewAt(3), gen: 2 });

    const both = tempDataDir();
    await seed(both, 'poe1', 3);
    await seed(both, 'poe2', 2);
    const poe2 = join(both, 'state-poe2.db');
    const before = readFileSync(poe2);
    expect((await rebuild(both, ['--game', 'poe1'])).exit).toBe(0);
    expect(readFileSync(poe2).equals(before)).toBe(true);
    expect(await learnedOf(both, 'poe2')).toEqual(EMPTY);

    const absent = tempDataDir();
    await seed(absent, 'poe1', 3);
    await seed(absent, 'poe2', 2);
    const today = await rebuild(absent, []);
    expect([today.exit, today.report === null ? null : 'game' in today.report]).toEqual([0, false]);
    expect(await learnedOf(absent, 'poe2')).toEqual({ view: viewAt(2), gen: 2 });
    expect(await learnedOf(absent, 'poe1')).toEqual(EMPTY);
  });
});
