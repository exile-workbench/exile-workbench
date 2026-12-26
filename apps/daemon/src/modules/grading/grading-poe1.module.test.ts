// @layer module. S30 R6, AC7: the grading module over the real jobs registry: one child job per open store, each run started with its own game's arguments, both killed at the stop.
import { LeagueIdSchema } from '@exile-workbench/contracts';
import { createJobRegistry, type Spawn } from '@exile-workbench/workers';
import { afterEach, describe, expect, it } from 'vitest';
import { jobsContextOf } from '../../jobs-context.ts';
import { testModuleContext } from '../../module-context.testing.ts';
import { gradingModule } from './index.ts';

const LEAGUES = {
  poe1: LeagueIdSchema.parse('Mercenaries'),
  poe2: LeagueIdSchema.parse('Dawn'),
} as const;

/** Children that run until killed, each one's arguments recorded. */
const recordingSpawn = () => {
  const seen: { readonly started: (readonly string[])[]; alive: number } = {
    started: [],
    alive: 0,
  };
  const spawn: Spawn = (request) => {
    seen.started.push(request.args);
    seen.alive += 1;
    const closed = Promise.withResolvers<number | null>();
    return {
      pid: 4242,
      onStdout: () => undefined,
      onStderr: () => undefined,
      onError: () => undefined,
      onClose: (fn) => {
        closed.promise.then(fn, () => undefined);
      },
      kill: () => {
        seen.alive -= 1;
        closed.resolve(null);
      },
    };
  };
  return { seen, spawn };
};

describe('grading module per game', () => {
  const stops: (() => Promise<void>)[] = [];
  const stopAll = async (): Promise<void> => {
    for (const stop of stops.splice(0).toReversed()) {
      await stop();
    }
  };
  afterEach(stopAll);

  const start = async (poe1: 'open' | 'failed') => {
    const { seen, spawn } = recordingSpawn();
    const jobs = createJobRegistry({
      clock: { now: () => 0, setTimer: () => () => undefined },
      wallMs: () => 1_800_000_000_000,
      rng: () => 0,
      game: () => ({ running: false }),
      spawn,
      binDir: 'ew-test-bin',
      history: {
        newest: () => ({ ok: true, value: [] }),
        newestChanged: () => ({ ok: true, value: null }),
        append: async () => Promise.resolve({ ok: true, value: { id: 1 } }),
      },
      state: { get: () => ({ ok: true, value: null }), put: () => undefined },
      log: { info: () => undefined, warn: () => undefined, error: () => undefined },
    });
    const base = testModuleContext('grading');
    const started = await gradingModule.start(
      {
        ...base,
        jobs: jobsContextOf('grading', () => jobs),
        poe2League: () => LEAGUES.poe2,
        leagueOf: (game) => LEAGUES[game],
        storeFor: (game) =>
          game === 'poe2' || poe1 === 'open'
            ? { ok: true, value: base.store }
            : { ok: false, error: { code: 'store.unavailable', game } },
      },
      {},
    );
    // The grading module's own stop, never the registry's stopAll: it must end both children itself.
    stops.push(async () => started.stop?.());
    return { seen, jobs };
  };

  const jobRow = (game: 'poe1' | 'poe2') => ({
    name: `grading-${game}`,
    game,
    kind: 'child',
    enabled: true,
  });

  it('with both stores open and a PoE1 league the registry holds grading-poe2 as today and grading-poe1 with --game poe1, --league of leagueOf poe1 and the PoE1 rules folder, and with storeFor poe1 Err grading-poe2 only', async () => {
    const both = await start('open');
    expect(both.jobs.rows()).toMatchObject([jobRow('poe2'), jobRow('poe1')]);
    const runs = ['grading-poe2', 'grading-poe1'].map(async (name) =>
      both.jobs.find(name)?.job.runNow({ force: true }),
    );
    await expect.poll(() => both.seen.started.length).toBe(2);
    const argsOf = (game: string) =>
      both.seen.started.find((args) => args.includes(game))?.slice(1);
    expect(argsOf('poe2')).toEqual([
      ...['--data-dir', 'ew-test-data', '--game', 'poe2', '--league', 'Dawn', '--rules'],
      expect.stringMatching(/docs[\\/]grading[\\/]$/u),
    ]);
    expect(argsOf('poe1')).toEqual([
      ...['--data-dir', 'ew-test-data', '--game', 'poe1', '--league', 'Mercenaries', '--rules'],
      expect.stringMatching(/docs[\\/]grading[\\/]poe1$/u),
    ]);
    expect(both.seen.alive).toBe(2);
    await stopAll();
    expect(both.seen.alive).toBe(0);
    await Promise.all(runs);

    const alone = await start('failed');
    expect(alone.jobs.rows()).toMatchObject([jobRow('poe2')]);
  });
});
