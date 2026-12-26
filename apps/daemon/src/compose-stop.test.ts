// @layer module. S7 R8, R9, AC7, AC27-AC29: the stop drains in-flight requests for at most DRAIN_MS on the injected sleep, then runs every closer under its own bound and exits 0, or 1 when one threw or overran; a finished run leaves no process hook behind.
import { fileURLToPath } from 'node:url';
import { fastify } from 'fastify';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { createLife } from './compose-life.ts';
import { runMain } from './compose.ts';
import { fakeClock } from './job-clock.testing.ts';
import { installTraffic } from './start/traffic.ts';

const DRAIN_MS = 5000;
/** S7 R8 (amended 10.12.2026): every closer above the stores. */
const CLOSER_BOUND_MS = 10_000;
/** S7 R8 (amended 10.12.2026): each store's close, a hang guard. */
const STORE_BOUND_MS = 30_000;
/** S7 R8 (amended 10.12.2026): the one budget every closer above the stores shares. */
const STOP_BUDGET_MS = 20_000;
/** S7 R9: the fatal path's bound on the close. */
const FATAL_BOUND_MS = 3000;
const BANK_SAVE_MS = 3000;
const STORE_FLUSH_SHORT_MS = 2000;

// One hand-driven clock for the life's drain, its closer bounds and the closers' own waits.
const clockedLife = () => {
  const hand = fakeClock(0);
  const sleep = async (ms: number, signal?: AbortSignal): Promise<void> =>
    new Promise<void>((resolve, reject) => {
      const cancel = hand.clock.setTimer(ms, resolve);
      signal?.addEventListener('abort', () => {
        cancel();
        reject(new Error('aborted'));
      });
    });
  const stderr: string[] = [];
  const io = { stdout: () => undefined, stderr: (text: string) => stderr.push(text) };
  const closed: string[] = [];
  return { hand, sleep, stderr, closed, life: createLife(io, sleep) };
};

const recording = (what: string, closed: string[]) => ({
  what,
  close: async () => {
    closed.push(what);
    return Promise.resolve();
  },
});

type Sleeps = {
  readonly asked: number[];
  readonly sleep: (ms: number) => Promise<void>;
  readonly wake: () => void;
};

// The fake clock: every sleep is recorded and resolves only when the test wakes it.
const handSleeps = (): Sleeps => {
  const asked: number[] = [];
  const waiting: (() => void)[] = [];
  return {
    asked,
    sleep: async (ms) =>
      new Promise<void>((resolve) => {
        asked.push(ms);
        waiting.push(resolve);
      }),
    wake: () => {
      for (const resolve of waiting.splice(0)) {
        resolve();
      }
    },
  };
};

const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 10; turn += 1) {
    await Promise.resolve();
  }
};

describe('compose stop', () => {
  it('a request that never finishes holds the stop for exactly the DRAIN_MS sleep, then the closers run and the exit is 0', async () => {
    const sleeps = handSleeps();
    const io = { stdout: () => undefined, stderr: () => undefined };
    const life = createLife(io, sleeps.sleep);
    const app = fastify();
    const traffic = installTraffic(app, life.isStopping, sleeps.sleep);
    life.attach({ traffic });
    const entered = Promise.withResolvers<undefined>();
    const release = Promise.withResolvers<undefined>();
    app.get('/slow', async () => {
      entered.resolve(undefined);
      await release.promise;
      return { ok: true };
    });
    const closed: string[] = [];
    life.push({
      what: 'probe',
      close: async () => {
        closed.push('probe');
        return Promise.resolve();
      },
    });
    await app.ready();
    const slow = app.inject({ method: 'GET', url: '/slow' });
    await entered.promise;

    life.stop('shutdown');
    await settle();

    expect(sleeps.asked).toEqual([DRAIN_MS]);
    expect(closed).toEqual([]);
    expect(await Promise.race([life.exited, Promise.resolve('running')])).toBe('running');

    sleeps.wake();
    expect(await life.exited).toBe(0);
    expect(closed).toEqual(['probe']);

    release.resolve(undefined);
    await slow;
    await app.close();
  });

  it('a closer that never settles holds the stop for exactly its 10000 ms bound, is named twice, the closers under it still run and the exit is 1', async () => {
    const rig = clockedLife();
    rig.life.push(recording('store', rig.closed));
    rig.life.push({ what: 'module hang', close: async () => new Promise<never>(() => undefined) });
    rig.life.push(recording('module first', rig.closed));

    rig.life.stop('shutdown');
    await rig.hand.advance(CLOSER_BOUND_MS - 1);

    expect(rig.closed).toEqual(['module first']);
    expect(await Promise.race([rig.life.exited, Promise.resolve('running')])).toBe('running');

    await rig.hand.advance(1);
    expect(await rig.life.exited).toBe(1);
    expect(rig.closed).toEqual(['module first', 'store']);
    expect(rig.stderr).toEqual([
      `daemon.close: module hang: did not close within ${String(CLOSER_BOUND_MS)} ms\n`,
      'daemon.stop: still open at exit: module hang\n',
    ]);
    // Every bound timer of a settled closer is cancelled: nothing of the stop is left armed.
    expect(rig.hand.pending()).toBe(0);
  });

  it('a closer that throws is named, the closers under it still run and the exit is 1', async () => {
    const rig = clockedLife();
    rig.life.push(recording('store', rig.closed));
    rig.life.push({
      what: 'module broken',
      close: async () => Promise.reject(new Error('stop failed')),
    });

    rig.life.stop('signal');
    await rig.hand.advance(0);

    expect(await rig.life.exited).toBe(1);
    expect(rig.closed).toEqual(['store']);
    expect(rig.stderr).toEqual(['daemon.close: module broken: stop failed\n']);
  });

  it('a store close inside its own bound is never cut, and starts only after a hung closer passed its bound and the bank saved at stop', async () => {
    const rig = clockedLife();
    const saved: string[] = [];
    const store = { open: true, saved, closeStarted: -1 };
    const STORE_FLUSH_MS = STORE_BOUND_MS - 1;
    rig.life.push({
      what: 'store',
      boundMs: STORE_BOUND_MS,
      outsideBudget: true,
      close: async () => {
        store.closeStarted = rig.hand.clock.now();
        await rig.sleep(STORE_FLUSH_MS);
        store.open = false;
        rig.closed.push('store');
      },
    });
    // The bank's stop-time save (X18): slow, inside its own bound, and it must reach an open store.
    rig.life.push({
      what: 'module bank',
      close: async () => {
        await rig.sleep(BANK_SAVE_MS);
        if (store.open) {
          store.saved.push('bank snapshot');
        }
      },
    });
    rig.life.push({ what: 'module hang', close: async () => new Promise<never>(() => undefined) });

    rig.life.stop('shutdown');
    await rig.hand.advance(CLOSER_BOUND_MS + BANK_SAVE_MS + STORE_FLUSH_MS - 1);

    expect(store.closeStarted).toBe(CLOSER_BOUND_MS + BANK_SAVE_MS);
    expect(store.saved).toEqual(['bank snapshot']);
    expect(rig.closed).toEqual([]);

    await rig.hand.advance(1);
    expect(await rig.life.exited).toBe(1);
    expect(rig.closed).toEqual(['store']);
    expect(rig.stderr).toEqual([
      `daemon.close: module hang: did not close within ${String(CLOSER_BOUND_MS)} ms\n`,
      'daemon.stop: still open at exit: module hang\n',
    ]);
  });

  it('a store close past its own bound is cut there and named, and the exit is 1', async () => {
    const rig = clockedLife();
    rig.life.push({
      what: 'store',
      boundMs: STORE_BOUND_MS,
      outsideBudget: true,
      close: async () => new Promise<never>(() => undefined),
    });

    rig.life.stop('shutdown');
    await rig.hand.advance(STORE_BOUND_MS - 1);
    expect(await Promise.race([rig.life.exited, Promise.resolve('running')])).toBe('running');

    await rig.hand.advance(1);
    expect(await rig.life.exited).toBe(1);
    expect(rig.stderr).toEqual([
      `daemon.close: store: did not close within ${String(STORE_BOUND_MS)} ms\n`,
      'daemon.stop: still open at exit: store\n',
    ]);
  });

  it('two stop requests at once and a fatal during the stop run each closer once and wait for the running close', async () => {
    const rig = clockedLife();
    const calls: string[] = [];
    rig.life.push({
      what: 'store',
      boundMs: STORE_BOUND_MS,
      outsideBudget: true,
      close: async () => {
        calls.push('store');
        await rig.sleep(STORE_FLUSH_SHORT_MS);
        rig.closed.push('store');
      },
    });
    rig.life.push({
      what: 'module one',
      close: async () => {
        calls.push('module one');
        return Promise.resolve();
      },
    });

    rig.life.stop('shutdown');
    rig.life.stop('signal');
    await rig.hand.advance(0);
    // R9 during a stop: the fatal path waits for the close already running (at most 3000 ms), never a second one.
    rig.life.fatal(new Error('late fault'));
    await rig.hand.advance(STORE_FLUSH_SHORT_MS - 1);
    expect(await Promise.race([rig.life.exited, Promise.resolve('running')])).toBe('running');

    await rig.hand.advance(1);
    expect(await rig.life.exited).toBe(1);
    expect(calls).toEqual(['module one', 'store']);
    expect(rig.closed).toEqual(['store']);
  });

  it('the stopping line states the whole stop bound: the drain, the shared budget at most, and each store bound', async () => {
    const rig = clockedLife();
    const lines: string[] = [];
    const logger = pino(
      { level: 'info' },
      {
        write: (line: string) => {
          lines.push(line);
        },
      },
    );
    rig.life.attach({ log: { logger, droppedLines: () => 0, close: () => undefined } });
    rig.life.push({
      what: 'store',
      boundMs: STORE_BOUND_MS,
      outsideBudget: true,
      close: async () => Promise.resolve(),
    });
    rig.life.push({
      what: 'store poe1',
      boundMs: STORE_BOUND_MS,
      outsideBudget: true,
      close: async () => Promise.resolve(),
    });
    for (const what of ['module one', 'module two', 'module three']) {
      rig.life.push(recording(what, rig.closed));
    }

    rig.life.stop('shutdown');
    await rig.hand.advance(0);

    expect(await rig.life.exited).toBe(0);
    // Three module bounds (30000 ms) exceed the shared budget: the budget counts, not their sum.
    const bound = DRAIN_MS + STOP_BUDGET_MS + 2 * STORE_BOUND_MS;
    expect(lines[0]).toContain(`"reason":"shutdown","boundMs":${String(bound)},"msg":"stopping"`);
  });

  it('the closers above the stores share one 20000 ms budget: a second hung closer gets what is left, a third none, the store close starts at 20000 and keeps its own 30000', async () => {
    const rig = clockedLife();
    const store = { closeStarted: -1 };
    const called: string[] = [];
    rig.life.push({
      what: 'store',
      boundMs: STORE_BOUND_MS,
      outsideBudget: true,
      close: async () => {
        store.closeStarted = rig.hand.clock.now();
        await rig.sleep(STORE_BOUND_MS - 1);
        rig.closed.push('store');
      },
    });
    for (const what of ['module c', 'module b', 'module a']) {
      rig.life.push({
        what,
        close: async () => {
          called.push(what);
          return new Promise<never>(() => undefined);
        },
      });
    }

    rig.life.stop('shutdown');
    await rig.hand.advance(STOP_BUDGET_MS - 1);
    expect(called).toEqual(['module a', 'module b']);
    expect(store.closeStarted).toBe(-1);

    await rig.hand.advance(1);
    // The third closer is still called (its timers stop), with nothing of the budget left to wait for.
    expect(called).toEqual(['module a', 'module b', 'module c']);
    expect(store.closeStarted).toBe(STOP_BUDGET_MS);
    await rig.hand.advance(STORE_BOUND_MS - 1);
    expect(await rig.life.exited).toBe(1);
    expect(rig.closed).toEqual(['store']);
    expect(rig.stderr).toEqual([
      `daemon.close: module a: did not close within ${String(CLOSER_BOUND_MS)} ms\n`,
      `daemon.close: module b: did not close within the ${String(STOP_BUDGET_MS)} ms stop budget\n`,
      `daemon.close: module c: did not close within the ${String(STOP_BUDGET_MS)} ms stop budget\n`,
      'daemon.stop: still open at exit: module a, module b, module c\n',
    ]);
  });

  it('a closer registered after the close began still runs under its bound, and a second close waits for it (a stop during the start)', async () => {
    const rig = clockedLife();
    rig.life.push({
      what: 'store',
      boundMs: STORE_BOUND_MS,
      outsideBudget: true,
      close: async () => {
        // A module still registering its stop while the close already runs.
        rig.life.push(recording('module late', rig.closed));
        await rig.sleep(STORE_FLUSH_SHORT_MS);
        rig.closed.push('store');
      },
    });

    const first = rig.life.closeAll();
    await rig.hand.advance(STORE_FLUSH_SHORT_MS);
    const second = rig.life.closeAll();

    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(rig.closed).toEqual(['store', 'module late']);
  });

  it('a fatal during a stop ends the process 3000 ms later even while a 10000 ms store close still runs (S7 R9)', async () => {
    const rig = clockedLife();
    rig.life.push({
      what: 'store',
      boundMs: STORE_BOUND_MS,
      outsideBudget: true,
      close: async () => rig.sleep(CLOSER_BOUND_MS),
    });

    rig.life.stop('shutdown');
    rig.life.fatal(new Error('fault at t=0'));
    await rig.hand.advance(FATAL_BOUND_MS - 1);
    expect(await Promise.race([rig.life.exited, Promise.resolve('running')])).toBe('running');

    await rig.hand.advance(1);
    expect(await rig.life.exited).toBe(1);
  });

  it('two runs in one process leave the count of each process listener as it was before the first', async () => {
    const events = ['SIGINT', 'SIGTERM', 'uncaughtException', 'unhandledRejection'] as const;
    const counts = (): number[] => events.map((event) => process.listenerCount(event));
    const before = counts();
    const stderr: string[] = [];
    // A refused flag ends the start at its first step: the run attaches the hooks and exits 1.
    const run = async (): Promise<number> =>
      runMain({
        argv: ['--no-such-flag'],
        localAppData: undefined,
        mainDir: fileURLToPath(new URL('./', import.meta.url)),
        modules: [],
        build: { version: '0.0.0', revision: 'test' },
        trade: {
          transports: [],
        },
        http: async () => Promise.reject(new Error('no network in tests')),
        gameData: {
          dir: 'ew-test-no-game-data',
          bundleUrl: new URL('./no-ee2-core.mjs', import.meta.url),
        },
        hubDir: 'ew-test-no-hub',
        io: { stdout: () => undefined, stderr: (text) => stderr.push(text) },
      });

    const codes = [await run(), await run()];

    expect(codes).toEqual([1, 1]);
    expect(stderr.filter((line) => line.startsWith('daemon.bad-flag:'))).toHaveLength(2);
    expect(counts()).toEqual(before);
  });
});
