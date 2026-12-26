// How many test files a run takes side by side, and how much slower they make each other. Exports CROWD, POB_WORKER_BYTES, SUITE_LIMIT_MS, freeWorkers,
// giveWay, crowdFrom, timesUnderLoad.
import { once } from 'node:events';
import { availableParallelism, constants, freemem, setPriority } from 'node:os';
import { URL } from 'node:url';
import { Worker } from 'node:worker_threads';

// 24.12.2026: six workers of the PoB leg and their engines held 5.4 GB.
const WORKER_BYTES = 1_000_000_000;
/** One worker of the PoB leg with its real engine. 25.12.2026: 22 of them left 0.1 to 0.7 GB of 32 free, and the leg took 524 s against 435 s with 16. */
export const POB_WORKER_BYTES = 1_400_000_000;

/** Workers share the processors with each other and with the engines and browsers the tests start: this much slower, at least. */
export const CROWD = 2;
/** The hang guard of one vitest run over many files. */
export const SUITE_LIMIT_MS = 3_600_000;

/** The memory in GB of a run whose job has a cap: with-timeout.exe has one, and Windows shows it to no node API (25.12.2026). */
const MEMORY_ENV = 'EW_MEMORY_GB';
// Past the cap the whole run is killed, and vitest's own process is no worker.
const SPARE_GB = 2;

/** @param {Readonly<Record<string, string | undefined>>} env @returns {number | undefined} */
const capOf = (env) => {
  const given = env[MEMORY_ENV];
  if (given === undefined || given === '') {
    return undefined;
  }
  const cap = Number(given);
  if (!Number.isFinite(cap) || cap <= 0) {
    throw new Error(`${MEMORY_ENV} is no number of GB: ${given}`);
  }
  return cap;
};

/**
 * One worker a thread ("take all the threads"), whatever else runs; only memory bounds them.
 * @param {Readonly<Record<string, string | undefined>>} env @param {{ readonly threads?: number, readonly freeBytes?: number, readonly workerBytes?: number }} [machine]
 */
export const freeWorkers = (
  env,
  { threads = availableParallelism(), freeBytes = freemem(), workerBytes = WORKER_BYTES } = {},
) => {
  const cap = capOf(env);
  const inCap = cap === undefined ? Infinity : (cap - SPARE_GB) * 1e9;
  const room = Math.min(freeBytes, inCap);
  const workers = Math.min(threads, Math.max(1, Math.floor(room / workerBytes)));
  const bound =
    inCap < freeBytes
      ? `${MEMORY_ENV} is ${String(cap)}, ${String(SPARE_GB)} GB of it kept for the rest`
      : `${(freeBytes / 1e9).toFixed(1)} GB of memory free`;
  const why = workers < threads ? `: ${bound}, ${String(workerBytes / 1e9)} GB a worker` : '';
  return { workers, line: `${String(workers)} of ${String(threads)} threads${why}` };
};

/** This process and all it starts from now on run below his game and his desktop: Windows hands the class down. */
export const giveWay = () => {
  setPriority(constants.priority.PRIORITY_BELOW_NORMAL);
};

/**
 * The gate's calibration on `count` threads at once, in ms: slow cores, shared ones and heat show here and not in one taken alone.
 * @param {number} count @returns {Promise<readonly number[]>}
 */
export const timesUnderLoad = async (count) => {
  const threads = Array.from(
    { length: count },
    () => new Worker(new URL('load-thread.mjs', import.meta.url)),
  );
  try {
    // All of them stand ready first: a thread that starts late would run alone.
    await Promise.all(threads.map(async (thread) => once(thread, 'message')));
    const ends = threads.map(async (thread) => once(thread, 'message'));
    threads.forEach((thread) => {
      thread.postMessage('go');
    });
    return (await Promise.all(ends)).map(([ms]) => Number(ms));
  } finally {
    await Promise.all(threads.map(async (thread) => thread.terminate()));
  }
};

/** How much slower the slowest thread was than one alone, never under the known crowd. @param {number | undefined} aloneMs @param {readonly number[]} loadedMs */
export const crowdFrom = (aloneMs, loadedMs) =>
  aloneMs === undefined || loadedMs.length === 0
    ? CROWD
    : Math.max(CROWD, Math.round((Math.max(...loadedMs) / aloneMs) * 100) / 100);
