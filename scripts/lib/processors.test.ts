// @layer module. ADR-0008: a run takes a worker for each thread, as many as its memory holds, and its time limits follow
// how much slower those workers make each other on this machine, measured and never less than the known two times.
import { constants } from 'node:os';
import { describe, expect, it } from 'vitest';
import { runChild } from '../../packages/config/testing/gate-fixture.ts';
import { loadScaledMs } from '../../packages/config/testing/index.ts';
import { CROWD, crowdFrom, freeWorkers, POB_WORKER_BYTES, timesUnderLoad } from './processors.mjs';

const GB = 1_000_000_000;

describe('the workers of a run', () => {
  it.each([
    { what: 'this PC', threads: 16, gigabytes: 43, line: '16 of 16 threads' },
    { what: 'a laptop', threads: 22, gigabytes: 22.5, line: '22 of 22 threads' },
    {
      what: 'one with little memory',
      threads: 22,
      gigabytes: 7.9,
      line: '7 of 22 threads: 7.9 GB of memory free, 1 GB a worker',
    },
    {
      what: 'one with none',
      threads: 22,
      gigabytes: 0.4,
      line: '1 of 22 threads: 0.4 GB of memory free, 1 GB a worker',
    },
  ])('$what: $line', ({ threads, gigabytes, line }) => {
    expect(freeWorkers({}, { threads, freeBytes: gigabytes * GB })).toEqual({
      workers: Number.parseInt(line, 10),
      line,
    });
  });

  it('stay inside a memory cap this process cannot see, with room for what is no worker', () => {
    const env = { EW_MEMORY_GB: '16' };

    expect(freeWorkers(env, { threads: 22, freeBytes: 40 * GB })).toEqual({
      workers: 14,
      line: '14 of 22 threads: EW_MEMORY_GB is 16, 2 GB of it kept for the rest, 1 GB a worker',
    });
    expect(freeWorkers(env, { threads: 22, freeBytes: 5 * GB }).workers).toBe(5);
    expect(() => freeWorkers({ EW_MEMORY_GB: 'lots' }, { threads: 22, freeBytes: GB })).toThrow(
      'EW_MEMORY_GB',
    );
  });

  it('count more memory for a worker that holds a real Path of Building', () => {
    expect(
      freeWorkers({}, { threads: 22, freeBytes: 22.5 * GB, workerBytes: POB_WORKER_BYTES }).workers,
    ).toBe(16);
  });

  it(
    'and all they start give way to his game and his desktop',
    async () => {
      const script = `import { spawnSync } from 'node:child_process';
import { giveWay } from ${JSON.stringify(import.meta.resolve('./processors.mjs'))};
giveWay();
const code = "process.stdout.write(String(require('node:os').getPriority()))";
process.stdout.write(spawnSync(process.execPath, ['-e', code], { encoding: 'utf8', windowsHide: true }).stdout);`;
      const run = await runChild(process.execPath, ['--input-type=module', '-e', script], '.');

      expect(run).toEqual({ code: 0, out: String(constants.priority.PRIORITY_BELOW_NORMAL) });
    },
    loadScaledMs(30_000),
  );
});

describe('the crowd its time limits follow', () => {
  it('is how much longer the slowest worker took beside the others', () => {
    expect(crowdFrom(357, [400, 1000, 700])).toBe(2.8);
  });

  it('is the known one when they took less, or nothing could be measured', () => {
    expect(crowdFrom(357, [400, 390])).toBe(CROWD);
    expect(crowdFrom(357, [])).toBe(CROWD);
    expect(crowdFrom(undefined, [900])).toBe(CROWD);
  });

  it(
    'each worker times the same work once',
    async () => {
      const times = await timesUnderLoad(2);

      expect(times).toHaveLength(2);
      expect(Math.min(...times)).toBeGreaterThan(0);
    },
    loadScaledMs(30_000),
  );
});
