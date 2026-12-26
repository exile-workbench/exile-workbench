// @layer unit. S13 R11, R14a, R15, R15a, R40, R41, AC11, AC39, AC40, AC41, AC42, AC45: the drain over a fake heavy read
// and a fake liquidity store. AC45's sample ts and learned_at are the learn op's (packages/store learn-op.test.ts).
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { PRICE_RUN_VERSION, type Result } from '@exile-workbench/contracts';
import type {
  ConsumeEntry,
  LearnFailure,
  LearnReport,
  LearnRun,
  LiquidityStore,
  UnconsumedRun,
} from '@exile-workbench/store';
import { createDrain, type Drain } from './drain.ts';
import { STORE_LEARNER } from './parse-run.ts';

const HOUR = 3_600_000;
const RUNGS = JSON.stringify([
  { droppedId: 'explicit.stat_1', droppedText: 'life', totalBefore: 1, totalAfter: 3 },
]);

const rowOf = (id: number, ts = 1_800_000_000_000 + id): UnconsumedRun => ({
  id,
  ts,
  league: 'L',
  category: 'Ring',
  origin: 'panel',
  answerV: PRICE_RUN_VERSION,
  rungs: RUNGS,
});

const report = (): LearnReport => ({
  kind: 'learned',
  rungs: 1,
  samples: 1,
  noKey: 0,
  outliers: [],
  rebases: [],
});

const ReadParamsSchema = z.object({ afterId: z.number(), limit: z.number() });

type LearnScript = (run: LearnRun, attempt: number) => Result<LearnReport, LearnFailure>;

type WorldState = {
  readonly rows: UnconsumedRun[];
  readonly learned: LearnRun[];
  readonly consumed: ConsumeEntry[];
  readonly reads: { afterId: number; limit: number }[];
  readonly logs: Record<string, unknown>[];
  maxConcurrentReads: number;
  onRead: (() => void) | null;
};

type World = WorldState & { readonly drain: Drain };

const settle = async (): Promise<void> => {
  for (let i = 0; i < 500; i += 1) {
    await Promise.resolve();
  }
};

const worldOf = (
  rows: UnconsumedRun[],
  script: LearnScript = () => ({ ok: true, value: report() }),
  progress = { gen: 1, lastCheckId: 0, unreadable: 0 },
): World => {
  const attempts = new Map<number, number>();
  let reading = 0;
  const world: WorldState = {
    rows,
    learned: [],
    consumed: [],
    reads: [],
    logs: [],
    maxConcurrentReads: 0,
    onRead: null,
  };
  const liquidity: Pick<LiquidityStore, 'progress' | 'learn' | 'consume'> = {
    progress: () => ({ ok: true, value: progress }),
    learn: async (run) => {
      await Promise.resolve();
      const attempt = (attempts.get(run.checkId) ?? 0) + 1;
      attempts.set(run.checkId, attempt);
      const answer = script(run, attempt);
      if (answer.ok) {
        world.learned.push(run);
      }
      return answer;
    },
    consume: async (entry) => {
      await Promise.resolve();
      world.consumed.push(entry);
      return { ok: true, value: undefined };
    },
  };
  const log = (obj: object): void => {
    world.logs.push({ ...obj });
  };
  const drain = createDrain({
    reads: {
      run: async (_name, params) => {
        reading += 1;
        world.maxConcurrentReads = Math.max(world.maxConcurrentReads, reading);
        const { afterId, limit } = ReadParamsSchema.parse(params);
        world.reads.push({ afterId, limit });
        const page = world.rows.filter((row) => row.id > afterId).slice(0, limit);
        world.onRead?.();
        await Promise.resolve();
        reading -= 1;
        return { ok: true, value: page };
      },
    },
    liquidity,
    learner: STORE_LEARNER,
    yieldMacrotask: async () => {
      await Promise.resolve();
    },
    logger: { info: log, warn: log, error: log },
  });
  return Object.assign(world, { drain });
};

const ids = (runs: readonly { readonly checkId: number }[]): number[] =>
  runs.map((run) => run.checkId);
const nine = (): UnconsumedRun[] => Array.from({ length: 9 }, (_, i) => rowOf(i + 1));
const opFail = (detail = 'boom'): Result<never, LearnFailure> => ({
  ok: false,
  error: { kind: 'op', detail },
});
const events = (w: World, event: string): Record<string, unknown>[] =>
  w.logs.filter((line) => line['event'] === event);

describe('drain', () => {
  it('the op of run 5 of 1..9 failing as op stops the drain with 6..9 unconsumed, and the next drain learns 5..9 in id order', async () => {
    const w = worldOf(nine(), (run, attempt) =>
      run.checkId === 5 && attempt === 1 ? opFail() : { ok: true, value: report() },
    );
    w.drain.trigger();
    await settle();
    expect(ids(w.learned)).toEqual([1, 2, 3, 4]);

    w.drain.trigger();
    await settle();
    expect(ids(w.learned)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(w.reads.at(-1)?.afterId).toBe(4);
  });

  it('run 5 failing as op on every try shows stuck { checkId 5, failures 2 } after the second failure, the third consumes it unreadable with detail op failed 3 times: <error>, logs liquidity.run_given_up, raises unreadable by 1, clears stuck and learns 6..9', async () => {
    const w = worldOf(nine(), (run) =>
      run.checkId === 5 ? opFail('boom') : { ok: true, value: report() },
    );
    w.drain.trigger();
    await settle();
    expect(w.drain.status().stuck).toEqual({ checkId: 5, failures: 1 });
    w.drain.trigger();
    await settle();
    expect(w.drain.status()).toEqual({
      backlog: 5,
      unreadable: 0,
      stuck: { checkId: 5, failures: 2 },
    });

    w.drain.trigger();
    await settle();
    expect(w.consumed).toEqual([
      { gen: 1, checkId: 5, kind: 'unreadable', detail: 'op failed 3 times: boom' },
    ]);
    expect(events(w, 'liquidity.run_given_up')).toHaveLength(1);
    expect(w.drain.status()).toEqual({ backlog: 0, unreadable: 1, stuck: null });
    expect(ids(w.learned)).toEqual([1, 2, 3, 4, 6, 7, 8, 9]);
  });

  it('run 5 failing as retry store.queue_full 5 times stays unconsumed and counts no failure', async () => {
    let retrying = true;
    const w = worldOf(nine(), (run, attempt) => {
      if (run.checkId !== 5) {
        return { ok: true, value: report() };
      }
      if (retrying) {
        return { ok: false, error: { kind: 'retry', code: 'store.queue_full', detail: 'full' } };
      }
      // After the retries, two op failures still leave it stuck, not given up: the retries counted nothing.
      return attempt <= 7 ? opFail() : { ok: true, value: report() };
    });
    for (let n = 0; n < 5; n += 1) {
      w.drain.trigger();
      await settle();
    }
    expect(w.drain.status().stuck).toBeNull();
    expect(w.consumed).toEqual([]);
    expect(ids(w.learned)).toEqual([1, 2, 3, 4]);

    retrying = false;
    w.drain.trigger();
    await settle();
    w.drain.trigger();
    await settle();
    expect(w.drain.status().stuck).toEqual({ checkId: 5, failures: 2 });
    expect(w.consumed).toEqual([]);
  });

  it('a new drain instance after two op failures of run 5 gives it 3 more tries', async () => {
    const first = worldOf(nine(), (run) =>
      run.checkId === 5 ? opFail() : { ok: true, value: report() },
    );
    first.drain.trigger();
    await settle();
    first.drain.trigger();
    await settle();
    expect(first.drain.status().stuck).toEqual({ checkId: 5, failures: 2 });
    await first.drain.stop();

    const restarted = worldOf(
      nine().slice(4),
      (run) => (run.checkId === 5 ? opFail() : { ok: true, value: report() }),
      {
        gen: 1,
        lastCheckId: 4,
        unreadable: 0,
      },
    );
    for (const failuresSeen of [1, 2]) {
      restarted.drain.trigger();
      await settle();
      expect(restarted.drain.status().stuck).toEqual({ checkId: 5, failures: failuresSeen });
    }
    restarted.drain.trigger();
    await settle();
    expect(restarted.consumed.map((entry) => entry.checkId)).toEqual([5]);
  });

  it('3 triggers during one drain start no second drain and chain one call, and a run recorded while the last chunk is read is consumed by that chained call', async () => {
    const w = worldOf(nine());
    w.onRead = () => {
      w.onRead = null;
      w.rows.push(rowOf(10));
      w.drain.trigger();
      w.drain.trigger();
      w.drain.trigger();
    };
    w.drain.trigger();
    await settle();

    expect(w.reads).toEqual([
      { afterId: 0, limit: 50 },
      { afterId: 9, limit: 50 },
    ]);
    expect(w.maxConcurrentReads).toBe(1);
    expect(ids(w.learned)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('a wall clock stepped back 2 h between two runs learns both in id order and chunking reads no wall clock', async () => {
    const t = 1_800_000_000_000;
    const w = worldOf([rowOf(1, t), rowOf(2, t - 2 * HOUR)]);
    w.drain.trigger();
    await settle();
    // The drain takes no clock at all: order is the row id, each run carries its row's ts.
    expect(w.learned.map((run) => [run.checkId, run.ts])).toEqual([
      [1, t],
      [2, t - 2 * HOUR],
    ]);
  });

  it('a rebase, an outlier, a given-up run and a drain call log one liquidity.rebased, one liquidity.outlier, one liquidity.run_given_up and one liquidity.drained line with the counts by kind, each with its R40 fields', async () => {
    const rows = [rowOf(1), rowOf(2), { ...rowOf(3), origin: 'background' }];
    const w = worldOf(rows, (run) => {
      if (run.checkId === 1) {
        return {
          ok: true,
          value: {
            ...report(),
            outliers: [{ key: 'explicit.stat_1', ratio: 11, median: 2, run: 1 }],
            rebases: [{ key: 'explicit.stat_1', run: 3, from: 2, to: 12 }],
          },
        };
      }
      return opFail('poison');
    });
    for (let n = 0; n < 3; n += 1) {
      w.drain.trigger();
      await settle();
    }
    expect(events(w, 'liquidity.outlier')).toEqual([
      {
        event: 'liquidity.outlier',
        checkId: 1,
        key: 'explicit.stat_1',
        ratio: 11,
        median: 2,
        run: 1,
      },
    ]);
    expect(events(w, 'liquidity.rebased')).toEqual([
      { event: 'liquidity.rebased', checkId: 1, key: 'explicit.stat_1', run: 3, from: 2, to: 12 },
    ]);
    expect(events(w, 'liquidity.run_given_up')).toEqual([
      { event: 'liquidity.run_given_up', checkId: 2, failures: 3, error: 'poison' },
    ]);
    expect(events(w, 'liquidity.drained').at(-1)).toEqual({
      event: 'liquidity.drained',
      read: 2,
      learned: 0,
      skipped: 1,
      unreadable: 0,
      givenUp: 1,
    });
  });

  it('a trigger landing in any microtask while the drain ends, between the loop returning and the drain going idle, still drains the run row it announces', async () => {
    const lost: number[] = [];
    // Each depth puts the one trigger one microtask later, so one of them lands between `loop()` returning and
    // `.finally` clearing `active`.
    for (let depth = 0; depth < 40; depth += 1) {
      const w = worldOf([rowOf(1)]);
      w.drain.trigger();
      for (let tick = 0; tick < depth; tick += 1) {
        await Promise.resolve();
      }
      w.rows.push(rowOf(2));
      w.drain.trigger();
      await settle();
      if (!w.learned.some((run) => run.checkId === 2)) {
        lost.push(depth);
      }
    }
    expect(lost).toEqual([]);
  });
});
