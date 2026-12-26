// A child entry for lock.e2e.test.ts (S5 R2, AC3-AC5): takes daemon.lock in its own process, so the test proves the lock across processes.
// Modes: `hold <dataDir>` prints `held` and holds until killed. `open <dataDir>` runs `openStore` over the M1 folders, so a
// write before the lock would show (AC3), prints `busy` once its first lock try found the lock held, then `<code> <waitedMs>`,
// exits 0 on open, 3 on store.locked, 4 otherwise. `open-hurried <dataDir>` is the same on a clock 20 times faster.
import type { StoreClocks, StoreLogger } from '../src/deps.ts';
import { acquireLock, type Lock, type StoreClock } from '../src/lock.ts';
import { openStore } from '../src/open.ts';
import { M1_FOLDERS } from './migrated-db.ts';

const EXIT_USAGE = 2;
const EXIT_LOCKED = 3;
const EXIT_OTHER = 4;
const HOLD_TICK_MS = 60_000;
/** `open-hurried`: this process's clock and timers run so many times faster than the wall's. */
const HURRY = 20;

// A real clock is allowed here: R24 binds store code, this file is a test driver run as its own process.
const realClock = (): StoreClock => ({
  // eslint-disable-next-line no-restricted-properties -- the test driver's monotonic clock (S5 R2 lock retry across processes)
  monoMs: () => performance.now(),
  sleep: async (ms) =>
    new Promise<void>((resolve) => {
      // eslint-disable-next-line no-restricted-globals -- the test driver's real timer for the 250 ms lock retry (S5 R2)
      setTimeout(resolve, ms);
    }),
});

const realStoreClocks = (hurry: number): StoreClocks => {
  const state = { busyPrinted: false };
  return {
    // eslint-disable-next-line no-restricted-properties -- the test driver's wall clock for row times (S5 AC3-AC5)
    nowMs: () => Date.now(),
    monoMs: () => realClock().monoMs() * hurry,
    // The lock e2e asserts the lock order only: a microtask stands in for the writer's hop.
    yieldMacrotask: async () => Promise.resolve(),
    setTimeout: (fn, ms) => {
      // The open takes the lock first, so its first timer is the retry sleep after a busy try (open.ts lockClock):
      // the test kills the holder only after this line, never before the child has tried the lock.
      if (!state.busyPrinted) {
        state.busyPrinted = true;
        process.stdout.write('busy\n');
      }
      // eslint-disable-next-line no-restricted-globals -- the test driver's real timer for the 250 ms lock retry (S5 R2)
      const timer = setTimeout(fn, ms / hurry);
      return () => {
        clearTimeout(timer);
      };
    },
  };
};

const silent: StoreLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const;

// The lock lives as long as this process: a timer keeps the event loop alive until the test kills it,
// and its callback keeps the lock reachable (an unreachable handle is closed by GC, freeing the lock).
const holdForever = async (lock: Lock): Promise<never> =>
  new Promise<never>(() => {
    // eslint-disable-next-line no-restricted-globals -- keeps the holder process alive until killed (S5 AC3, AC4)
    setInterval(() => lock, HOLD_TICK_MS);
  });

const hold = async (dataDir: string): Promise<number> => {
  const locked = await acquireLock({ dataDir, clock: realClock() });
  if (!locked.ok) {
    process.stdout.write(`${locked.error.code} 0\n`);
    process.stderr.write(`${locked.error.detail}\n`);
    return locked.error.code === 'store.locked' ? EXIT_LOCKED : EXIT_OTHER;
  }
  process.stdout.write('held\n');
  return holdForever(locked.value);
};

// The whole open path, not the lock alone: AC3 must see a state-file write that comes before the lock.
const openOnce = async (dataDir: string, hurry: number): Promise<number> => {
  const clocks = realStoreClocks(hurry);
  const startMs = clocks.monoMs();
  const opened = await openStore({
    dataDir,
    game: 'poe2',
    migrations: M1_FOLDERS,
    clocks,
    logger: silent,
    settingsSchemas: {},
  });
  const waitedMs = String(Math.round(clocks.monoMs() - startMs));
  if (!opened.ok) {
    process.stdout.write(`${opened.error.code} ${waitedMs}\n`);
    process.stderr.write(`${opened.error.detail}\n`);
    return opened.error.code === 'store.locked' ? EXIT_LOCKED : EXIT_OTHER;
  }
  process.stdout.write(`locked ${waitedMs}\n`);
  await opened.value.close();
  return 0;
};

const run = async (args: readonly string[]): Promise<number> => {
  const [mode, dataDir] = args;
  if (dataDir !== undefined && (mode === 'open' || mode === 'open-hurried')) {
    return openOnce(dataDir, mode === 'open' ? 1 : HURRY);
  }
  if (dataDir !== undefined && mode === 'hold') {
    return hold(dataDir);
  }
  process.stderr.write('usage: lock-holder.ts hold|open|open-hurried <dataDir>\n');
  return EXIT_USAGE;
};

// eslint-disable-next-line no-restricted-syntax -- this file is a process entry run by the test, not an imported module
const code = await run(process.argv.slice(2));
// eslint-disable-next-line no-restricted-syntax, no-restricted-properties -- the test driver's entry is the one place it exits
process.exit(code);
