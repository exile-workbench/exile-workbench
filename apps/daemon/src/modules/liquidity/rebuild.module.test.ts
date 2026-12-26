// @layer module. S13 R16, R17, R19, AC16, AC17, AC19, AC20, AC47: `daemon --rebuild liquidity` over temp data folders
// written by openDaemonStore, the seed lines written as S11 would write them.
// eslint-disable-next-line no-restricted-imports -- the tests build temp data folders and write the export-pg seed lines (S13 constraints: temp files in AC16-AC21, AC47)
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// eslint-disable-next-line no-restricted-imports -- the test clock fires its short timers on a real macrotask
import { setImmediate as onMacrotask } from 'node:timers';
import { describe, expect, it, onTestFinished } from 'vitest';
import { z } from 'zod';
import { itemHash, LeagueIdSchema, parseJson, PRICE_RUN_VERSION } from '@exile-workbench/contracts';
import type { AskRecord, Store } from '@exile-workbench/store';
import type { Clock } from '../../adapters/clock.ts';
import { createStoreLog, openDaemonStore } from '../../start/store.ts';
import { STORE_LEARNER, parseRun } from './parse-run.ts';
import { rebuildExitOf, runLiquidityRebuild } from './rebuild.ts';

const NOON = Date.UTC(2026, 9, 30, 12, 0, 0);
const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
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

type Rung = { droppedId: string; totalBefore: number; totalAfter: number };

const ask = (n: number, rungs: readonly Rung[], listings = 0): AskRecord => ({
  kind: 'run',
  rulesV: null,
  ownKey: null,
  ts: NOON - 100_000 + n,
  runId: `run-${String(n)}`,
  replayOf: null,
  league: LEAGUE,
  origin: 'panel',
  itemHash: itemHash(`Ring ${String(n)}`),
  itemText: `Ring ${String(n)}`,
  rung0Hash: 'r0',
  category: 'Ring',
  status: 'ok',
  answer: JSON.stringify({
    listings: Array.from({ length: listings }, (_, k) => ({
      id: `listing-${String(n)}-${String(k)}`,
      chaos: k,
    })),
    rungs: rungs.map((rung) => ({ ...rung, droppedText: rung.droppedId })),
  }),
  answerV: PRICE_RUN_VERSION,
  refusal: null,
  searches: 1,
  fetches: 1,
});

const open = async (dataDir: string): Promise<Store> => {
  const opened = await openDaemonStore({
    dataDir,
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

/** S11's export-pg seed lines of the two liquidity tables. */
const writeSeed = (dataDir: string, seed: { rows: string[]; samples: string[] }): void => {
  for (const [stream, lines] of [
    ['mod_liquidity', seed.rows],
    ['liquidity_samples', seed.samples],
  ] as const) {
    const dir = join(dataDir, 'archive', 'poe2', 'export-pg', stream);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '2026-10-30.jsonl'), lines.join(''));
  }
};

/** A data folder holding `asks` as price_checks rows and, when given, the seed lines. */
const dataDirWith = async (
  asks: readonly AskRecord[],
  seed?: { rows: string[]; samples: string[] },
): Promise<string> => {
  const dataDir = mkdtempSync(join(tmpdir(), 'ew-liquidity-rebuild-'));
  onTestFinished(() => {
    rmSync(dataDir, { recursive: true, force: true });
  });
  const store = await open(dataDir);
  for (const rec of asks) {
    const written = await store.pricing.recordAsk(rec);
    if (!written.ok) {
      throw new Error(written.error.detail);
    }
  }
  await store.close();
  if (seed !== undefined) {
    writeSeed(dataDir, seed);
  }
  return dataDir;
};

type SeedValue = {
  readonly ewma: number | null;
  readonly samples: number;
  readonly updatedAt: number;
};

const seedRow = (statId: string, { ewma, samples, updatedAt }: SeedValue): string =>
  `${JSON.stringify({ v: 1, table: 'mod_liquidity', row: { league: LEAGUE, category: 'Ring', stat_id: statId, drop_ratio_ewma: ewma, samples, updated_at: updatedAt } })}\n`;
const seedSample = (id: number, statId: string, ratio: number): string =>
  `${JSON.stringify({ v: 1, table: 'liquidity_samples', row: { id, ts: NOON - 10_000_000 + id, league: LEAGUE, category: 'Ring', stat_id: statId, ratio, total_before: 1, total_after: 3, accepted: true } })}\n`;

const run = async (dataDir: string): Promise<{ exit: number; report: Record<string, unknown> }> => {
  const out: string[] = [];
  const exit = await runLiquidityRebuild({
    dataDir,
    clock: fakeClock(),
    modules: [],
    io: { stdout: (line) => out.push(line), stderr: () => undefined },
  });
  expect(out).toHaveLength(1);
  const report = parseJson(out[0] ?? '{}', z.record(z.string(), z.unknown()), 'RebuildReport');
  if (!report.ok) {
    throw new Error('the rebuild report is no JSON object');
  }
  return { exit, report: report.value };
};

const viewOf = async (dataDir: string) => {
  const store = await open(dataDir);
  try {
    return { view: store.liquidity.view(LEAGUE, 'Ring'), progress: store.liquidity.progress() };
  } finally {
    await store.close();
  }
};

const REPORT = {
  gen: 2,
  seedRows: 0,
  seedSamples: 0,
  nullRows: 0,
  badLines: 0,
  runs: { learned: 0, skipped: 0, unreadable: 0 },
} as const;

describe('rebuild liquidity', () => {
  it('rebuildExitOf answers 0 for a clean commit, 1 for bad seed lines and for a retry failure (disk full), 2 for an op refusal, store.locked and an archive read error', () => {
    expect(rebuildExitOf({ kind: 'rebuilt', result: { ok: true, value: REPORT } })).toBe(0);
    expect(
      rebuildExitOf({ kind: 'rebuilt', result: { ok: true, value: { ...REPORT, badLines: 1 } } }),
    ).toBe(1);
    expect(
      rebuildExitOf({ kind: 'rebuilt', result: { ok: true, value: { ...REPORT, nullRows: 1 } } }),
    ).toBe(1);
    expect(
      rebuildExitOf({
        kind: 'rebuilt',
        result: { ok: false, error: { kind: 'retry', code: 'store.write', detail: 'SQLITE_FULL' } },
      }),
    ).toBe(1);
    expect(
      rebuildExitOf({
        kind: 'rebuilt',
        result: { ok: false, error: { kind: 'op', detail: 'refused' } },
      }),
    ).toBe(2);
    expect(rebuildExitOf({ kind: 'not-opened', reason: 'store-locked: held' })).toBe(2);
    expect(
      rebuildExitOf({
        kind: 'rebuilt',
        result: { ok: false, error: { code: 'store.read', detail: 'EIO' } },
      }),
    ).toBe(2);
  });

  it("archive lines of 3 seed rows with one key twice and 6 samples and 4 stored runs give generation 2 with the newer row as the start, 6 export-pg samples, the 4 runs' samples and 4 generation-2 liquidity_runs rows beside its rebuild row, exit 0, and a drain after the next open reads 0 rows", async () => {
    const dataDir = await dataDirWith(
      [1, 2, 3, 4].map((n) => ask(n, [{ droppedId: 'b', totalBefore: n, totalAfter: n }])),
      {
        rows: [
          seedRow('a', { ewma: 2, samples: 5, updatedAt: 100 }),
          seedRow('a', { ewma: 3, samples: 6, updatedAt: 200 }),
          seedRow('c', { ewma: 4, samples: 1, updatedAt: 50 }),
        ],
        samples: [1, 2, 3, 4, 5, 6].map((id) => seedSample(id, 'a', 2)),
      },
    );
    const { exit, report } = await run(dataDir);

    expect(exit).toBe(0);
    expect(report).toMatchObject({
      mode: 'liquidity',
      exit: 0,
      gen: 2,
      seedRows: 2,
      seedSamples: 6,
      runs: { learned: 4, skipped: 0, unreadable: 0 },
    });
    const after = await viewOf(dataDir);
    expect(after.view).toEqual({
      ok: true,
      value: new Map([
        ['a', { ewma: 3, samples: 6 }],
        ['b', { ewma: 1, samples: 4 }],
        ['c', { ewma: 4, samples: 1 }],
      ]),
    });
    // The drain resumes after the newest consumed id: every run row is consumed, so its next read is empty.
    expect(after.progress).toEqual({ ok: true, value: { gen: 2, lastCheckId: 4, unreadable: 0 } });
  });

  it('a seed history of 5 ratios near 2.0 rejects a stored rung of ratio 11 that generation 1 accepted', async () => {
    const dataDir = await dataDirWith(
      [ask(1, [{ droppedId: 'k', totalBefore: 0, totalAfter: 10 }])],
      {
        rows: [seedRow('k', { ewma: 2, samples: 5, updatedAt: 100 })],
        samples: [1.9, 2, 2.1, 2, 1.95].map((ratio, i) => seedSample(i + 1, 'k', ratio)),
      },
    );
    // Generation 1: the drain learns the run with no history, so 11 is accepted.
    const first = await open(dataDir);
    const parsed = parseRun({
      id: 1,
      ts: NOON,
      league: LEAGUE,
      category: 'Ring',
      origin: 'panel',
      answerV: PRICE_RUN_VERSION,
      rungs: JSON.stringify([{ droppedId: 'k', droppedText: 'k', totalBefore: 0, totalAfter: 10 }]),
    });
    if (parsed.kind !== 'learn') {
      throw new Error('did not parse');
    }
    expect(
      await first.liquidity.learn(parsed.run, { gen: 1, learner: STORE_LEARNER }),
    ).toMatchObject({ ok: true, value: { outliers: [] } });
    expect(first.liquidity.view(LEAGUE, 'Ring')).toEqual({
      ok: true,
      value: new Map([['k', { ewma: 11, samples: 1 }]]),
    });
    await first.close();

    expect((await run(dataDir)).exit).toBe(0);
    expect((await viewOf(dataDir)).view).toEqual({
      ok: true,
      value: new Map([['k', { ewma: 2, samples: 5 }]]),
    });
  });

  it('a seed line that is not JSON or holds drop_ratio_ewma null is skipped, counted and exits 1, and no seed stream rebuilds from the runs alone and exits 0', async () => {
    const bad = await dataDirWith([ask(1, [{ droppedId: 'b', totalBefore: 1, totalAfter: 3 }])], {
      rows: [
        seedRow('a', { ewma: 2, samples: 5, updatedAt: 100 }),
        'not json\n',
        seedRow('n', { ewma: null, samples: 1, updatedAt: 100 }),
      ],
      samples: [],
    });
    const badRun = await run(bad);
    expect(badRun.exit).toBe(1);
    expect(badRun.report).toMatchObject({ badLines: 1, nullRows: 1, seedRows: 1 });

    const bare = await dataDirWith([ask(1, [{ droppedId: 'b', totalBefore: 1, totalAfter: 3 }])]);
    const bareRun = await run(bare);
    expect(bareRun.exit).toBe(0);
    expect((await viewOf(bare)).view).toEqual({
      ok: true,
      value: new Map([['b', { ewma: 2, samples: 1 }]]),
    });
  });

  it('two rebuilds over the same lines and rows leave equal mod_liquidity rows', async () => {
    const dataDir = await dataDirWith(
      [1, 2, 3].map((n) => ask(n, [{ droppedId: 'a', totalBefore: n, totalAfter: 2 * n }])),
      {
        rows: [seedRow('a', { ewma: 2, samples: 5, updatedAt: 100 })],
        samples: [1, 2, 3, 4, 5].map((id) => seedSample(id, 'a', 2)),
      },
    );
    expect((await run(dataDir)).exit).toBe(0);
    const first = (await viewOf(dataDir)).view;
    expect((await run(dataDir)).exit).toBe(0);
    const second = await viewOf(dataDir);
    expect(second.view).toEqual(first);
    expect(second.progress).toMatchObject({ ok: true, value: { gen: 3 } });
  });

  // AC47 needs a forced gc: vitest's fork pool starts without --expose-gc, so the bound is checked only where it runs.
  it.runIf(typeof globalThis.gc === 'function')(
    'over 10,000 run rows whose answers carry 50 listings each the heap growth after a forced gc stays under the bytes of 100 such answers',
    async () => {
      const asks = Array.from({ length: 10_000 }, (_, i) =>
        ask(i + 1, [{ droppedId: 'a', totalBefore: 1, totalAfter: 3 }], 50),
      );
      const dataDir = await dataDirWith(asks);
      const answerBytes = Buffer.byteLength(asks[0]?.answer ?? '', 'utf8');
      globalThis.gc?.();
      const before = process.memoryUsage().heapUsed;
      expect((await run(dataDir)).exit).toBe(0);
      globalThis.gc?.();
      expect(process.memoryUsage().heapUsed - before).toBeLessThan(100 * answerBytes);
    },
    120_000,
  );
});
