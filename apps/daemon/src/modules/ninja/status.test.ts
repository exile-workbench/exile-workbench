// @layer unit. S8 Task 18 (R9, R33, AC38): passAgeMs sums the interest spans and the ninja-poe2 job's status is built from memory alone.
import {
  LeagueIdSchema,
  NINJA_EXCHANGE_TYPES,
  NINJA_TYPES,
  NinjaPriceTableSchema,
} from '@exile-workbench/contracts';
import type { NinjaPassRow, NinjaStore } from '@exile-workbench/store';
import { createJob, type InProcessSpec, type JobDeps, type M2Job } from '@exile-workbench/workers';
import { describe, expect, it } from 'vitest';
import { createNinjaJob } from './ninja-job.ts';
import { createNinjaStatus } from './status.ts';

// ctx.jobs.define for a test: the engine on the test's clock, its stop awaited as the registry's is.
const defineOn =
  (deps: JobDeps) =>
  (spec: InProcessSpec): M2Job => {
    const job = createJob(spec, deps);
    return {
      ...job,
      stop: async () => {
        job.stop();
        await Promise.resolve();
      },
    };
  };

const LEAGUE = LeagueIdSchema.parse('Forbidden Rites');
const WALL_MS = 1_800_000_000_000;
const MONO_MS = 50_000_000;
const SPAN_MS = 2_700_000;
const GAP_MS = 3_600_000;
const SHA = 'e36aedc27fe80e8dd151923d12b4422ad8a89b23d4938d9cf3e097f64f2c02e1';

const storedRow = (): NinjaPassRow => ({
  id: 9,
  league: LEAGUE,
  ts: WALL_MS - 60_000,
  first_download_ms: WALL_MS - 60_000,
  currency_sha256: SHA,
  divine_chaos: 10,
  exalted_per_divine: 500,
  // S17 R1: a row that asked the unique types stays fresh, so every tick idles.
  types: JSON.stringify(NINJA_TYPES),
  missing: '[]',
  parts: '{}',
  prices_v: 1,
  prices: JSON.stringify(
    NinjaPriceTableSchema.parse({
      v: 1,
      divineChaos: 10,
      exaltedPerDivine: 500,
      exaltedChaos: 0.02,
      byTradeId: { chaos: 1, divine: 10, exalted: 0.02 },
      lines: {},
      readTypes: [...NINJA_EXCHANGE_TYPES],
      currencySha256: SHA,
    }),
  ),
  payload: '{}',
});

const unused = (): never => {
  throw new Error('not reached in this test');
};

describe('status', () => {
  it('passAgeMs is the sum of two 2700000 ms interest spans across a 1 h gap and the job row ninja-poe2 is built with 0 store calls', () => {
    const now = { mono: MONO_MS };
    const calls: string[] = [];
    // A counting store: every call is named, none may come from the status parts.
    const store: Pick<NinjaStore, 'insertPass' | 'newest'> = {
      newest: (league, n) => {
        calls.push(`newest ${league} ${String(n)}`);
        return { ok: true, value: [storedRow()] };
      },
      insertPass: async () => {
        calls.push('insertPass');
        return Promise.resolve({ ok: true, value: { id: 10 } });
      },
    };
    const clock = { now: () => now.mono, setTimer: () => () => undefined };
    const job = createNinjaJob({
      notBeforeMs: () => null,
      independentRate: null,
      define: defineOn({ clock, wallMs: () => WALL_MS, rng: () => 0 }),
      clock,
      // The wall clock stands still: the stored pass stays fresh, so a read never asks the job.
      wallMs: () => WALL_MS,
      rng: () => 0,
      league: () => LEAGUE,
      enabled: () => true,
      gameRunning: () => null,
      acquire: unused,
      observe: unused,
      transport: null,
      archive: { appendAnswer: unused },
      store,
      newId: unused,
      logger: { info: () => undefined, warn: () => undefined },
    });
    const status = createNinjaStatus({
      league: () => LEAGUE,
      passAgeOf: job.passAgeOf,
    });
    expect(calls).toStrictEqual([`newest ${LEAGUE} 1`]);

    expect(status.passAgeMs()).toBeNull();
    expect(job.view(LEAGUE)).toMatchObject({ kind: 'ready', from: { overviewId: 9 } });
    now.mono += SPAN_MS;
    expect(status.passAgeMs()).toBe(SPAN_MS);
    now.mono += GAP_MS;
    expect(status.passAgeMs()).toBeNull();
    expect(job.view(LEAGUE).kind).toBe('ready');
    now.mono += SPAN_MS;

    const before = calls.length;
    expect(status.passAgeMs()).toBe(2 * SPAN_MS);
    // S10 R2: the workers row is the jobs module's, built from the job's own status.
    const row = job.status();
    expect(calls).toHaveLength(before);
    expect(calls).toStrictEqual([`newest ${LEAGUE} 1`]);
    expect(row).toMatchObject({
      name: 'ninja-poe2',
      game: 'poe2',
      enabled: true,
      lastTick: null,
      lastOutcome: null,
      consecutiveFailures: 0,
      standDownUntilMs: null,
      degraded: false,
    });
  });

  it('while PoE2 runs and nothing reads, passAgeMs counts the ticks as interest (R9)', async () => {
    const now = { mono: MONO_MS };
    const timers: { at: number; fn: () => void }[] = [];
    const flush = async (): Promise<void> => {
      for (let i = 0; i < 50; i += 1) {
        await Promise.resolve();
      }
    };
    // Fires due timers in time order, letting each tick settle.
    const advance = async (ms: number): Promise<void> => {
      const target = now.mono + ms;
      for (;;) {
        const next = timers.toSorted((a, b) => a.at - b.at)[0];
        if (next === undefined || next.at > target) {
          break;
        }
        timers.splice(timers.indexOf(next), 1);
        now.mono = next.at;
        next.fn();
        await flush();
      }
      now.mono = target;
    };
    const clock = {
      now: () => now.mono,
      setTimer: (ms: number, fn: () => void) => {
        const timer = { at: now.mono + ms, fn };
        timers.push(timer);
        return () => {
          timers.splice(timers.indexOf(timer), 1);
        };
      },
    };
    const job = createNinjaJob({
      notBeforeMs: () => null,
      independentRate: null,
      define: defineOn({ clock, wallMs: () => WALL_MS, rng: () => 0 }),
      clock,
      // The stored pass stays fresh: every tick idles.
      wallMs: () => WALL_MS,
      rng: () => 0,
      league: () => LEAGUE,
      enabled: () => true,
      gameRunning: () => true,
      acquire: unused,
      observe: unused,
      transport: null,
      archive: { appendAnswer: unused },
      store: { newest: () => ({ ok: true, value: [storedRow()] }), insertPass: unused },
      newId: unused,
      logger: { info: () => undefined, warn: () => undefined },
    });
    const status = createNinjaStatus({
      league: () => LEAGUE,
      passAgeOf: job.passAgeOf,
    });

    job.start();
    await advance(SPAN_MS);
    expect(job.status().lastOutcome).toBe('unchanged');
    expect(status.passAgeMs()).toBe(SPAN_MS);
    await job.stop();
  });
});
