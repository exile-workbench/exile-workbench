// @layer e2e. S28 R3, R4, R5, R7, R8, AC12: the composed daemon (runMain) over a temp data folder, a fake GGG counting requests and
// a job clock of its own: an hour of fake time with the PoE1 workers off, and the same hour with one on as the control.
// lift-verified 2026-11-30 no-restricted-imports fires on node:fs/promises without it
// eslint-disable-next-line no-restricted-imports -- the test builds and removes its own temp data folders and reads its token
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loopbackFetch } from '@exile-workbench/config/testing';
import {
  StatusSchema,
  type Game,
  type JsonObject,
  type WorkerStatus,
} from '@exile-workbench/contracts';
import { createSessionStore } from '@exile-workbench/trade';
import type { JobSpec } from '@exile-workbench/workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createClock } from '../src/adapters/clock.ts';
import { runMain } from '../src/compose.ts';
import { defineModule, type DaemonModule } from '../src/define-module.ts';
import { MODULES } from '../src/modules.ts';
import { jobsDefinition } from '../src/modules/jobs/index.ts';
import { CONTACT, fakeDpapi } from './local-daemon.ts';

const READY = /daemon\.ready: 127\.0\.0\.1:(\d+)/;
// Three composed daemons in turn, each opening both stores, under gate load.
const TEST_TIMEOUT_MS = 60_000;
const WAIT_MS = 10_000;
const HOUR_MS = 3_600_000;
const STEP_MS = 300_000;

type Timer = { readonly at: number; readonly fn: () => void };

/** The jobs' monotonic clock: it moves only by `advance`, which fires each due timer in order. */
const fakeTime = () => {
  const state: { now: number; timers: Timer[] } = { now: 0, timers: [] };
  const due = (to: number): Timer | undefined =>
    state.timers.filter((t) => t.at <= to).toSorted((a, b) => a.at - b.at)[0];
  return {
    monoMs: () => state.now,
    setTimer: (ms: number, fn: () => void) => {
      const timer: Timer = { at: state.now + ms, fn };
      state.timers.push(timer);
      return () => {
        state.timers = state.timers.filter((t) => t !== timer);
      };
    },
    advance: (ms: number) => {
      const to = state.now + ms;
      for (let next = due(to); next !== undefined; next = due(to)) {
        const fired = next;
        state.timers = state.timers.filter((t) => t !== fired);
        state.now = Math.max(state.now, fired.at);
        fired.fn();
      }
      state.now = to;
    },
  };
};

type FakeTime = ReturnType<typeof fakeTime>;

/** The registry's modules, the jobs module over the fake clock with a spawn that must not run, each defined spec kept. */
const modulesOf = (time: FakeTime, specs: JobSpec[]): readonly DaemonModule[] => {
  const jobs = defineModule(
    jobsDefinition({
      spawn: () => {
        throw new Error('no child in this test');
      },
    }),
  );
  // An hour of fake time would read the game logs of the PC the test runs on.
  return MODULES.filter(({ name }) => name !== 'characters').map((m) =>
    m.name === 'jobs'
      ? {
          ...jobs,
          start: async (ctx, raw) => {
            const { monoMs, setTimer } = time;
            const clock = { ...ctx.clock, monoMs, setTimer, random: () => 0 };
            const started = await jobs.start({ ...ctx, clock }, raw);
            const registry = started.jobs;
            return registry === undefined
              ? started
              : {
                  ...started,
                  jobs: {
                    ...registry,
                    define: (owner, spec) => {
                      specs.push(spec);
                      return registry.define(owner, spec);
                    },
                  },
                };
          },
        }
      : m,
  );
};

type World = {
  readonly sent: readonly string[];
  readonly specs: readonly JobSpec[];
  readonly workers: readonly WorkerStatus[];
};

const startMain = async (
  dataDir: string,
  o: { readonly time: FakeTime; readonly specs: JobSpec[]; readonly sent: string[] },
) => {
  const out: string[] = [];
  const port = Promise.withResolvers<number>();
  const write = (text: string): void => {
    out.push(text);
    const found = READY.exec(out.join(''))?.[1];
    if (found !== undefined) {
      port.resolve(Number(found));
    }
  };
  const src = fileURLToPath(new URL('../src/', import.meta.url));
  const exited = runMain({
    argv: ['--data-dir', dataDir, '--port', '0'],
    localAppData: undefined,
    mainDir: src,
    hubDir: 'ew-test-no-hub',
    modules: modulesOf(o.time, o.specs),
    build: { version: '0.0.0', revision: 'test' },
    trade: {
      transports: [],
    },
    http: async (url) => {
      o.sent.push(new URL(url).pathname);
      return Promise.resolve(
        new Response('{"result":[],"total":0}', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    },
    dpapi: fakeDpapi,
    gameData: { dir: src, bundleUrl: new URL('../src/no-ee2-core.mjs', import.meta.url) },
    io: { stdout: write, stderr: write },
  });
  exited.then(
    (code) => {
      port.reject(new Error(`daemon exited ${String(code)} before ready: ${out.join('')}`));
    },
    (error: unknown) => {
      port.reject(error);
    },
  );
  const bound = await port.promise;
  const token = await readFile(join(dataDir, 'daemon-token'), 'ascii');
  const call = async (
    method: 'GET' | 'POST',
    path: string,
    json?: JsonObject,
  ): Promise<unknown> => {
    const response = await loopbackFetch(bound, path, {
      method,
      headers: {
        'x-apt-token': token,
        ...(json === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(json === undefined ? {} : { body: JSON.stringify(json) }),
      signal: AbortSignal.timeout(WAIT_MS),
    });
    return response.json();
  };
  return { call, exited };
};

/** One daemon over `dataDir` for an hour of fake time, then until `until` holds of what it sent. */
const hourOf = async (
  dataDir: string,
  o: {
    readonly until?: (sent: readonly string[]) => void;
    /** The game the overlay reports running before the hour. */
    readonly running?: Game;
  } = {},
): Promise<World> => {
  const time = fakeTime();
  const specs: JobSpec[] = [];
  const sent: string[] = [];
  const { call, exited } = await startMain(dataDir, { time, specs, sent });
  const statusOf = async () => StatusSchema.parse(await call('GET', '/status'));
  try {
    if (o.running !== undefined) {
      const report = { running: true, atMs: createClock().nowMs(), game: o.running };
      expect(await call('POST', '/game/presence', report)).toEqual({ ok: true });
    }
    for (let at = 0; at < HOUR_MS; at += STEP_MS) {
      time.advance(STEP_MS);
      // A loopback answer is the turn a fired tick's own awaits run in.
      await statusOf();
    }
    await vi.waitFor(
      () => {
        o.until?.(sent);
      },
      { timeout: WAIT_MS, interval: 5 },
    );
    return { sent, specs, workers: (await statusOf()).workers };
  } finally {
    await call('POST', '/shutdown');
    expect(await exited).toBe(0);
  }
};

const poe1Trade = (sent: readonly string[]): readonly string[] =>
  sent.filter(
    (path) => path.startsWith('/api/trade/search/') || path.startsWith('/api/trade/history/'),
  );

describe('PoE1 workers e2e', () => {
  const dirs: string[] = [];
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })));
  });
  const freshDir = async (): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), 'ew-workers-poe1-'));
    dirs.push(dir);
    return dir;
  };

  /** A folder that could send: both leagues, an account, a contact, background on and a stored session. */
  const configuredDir = async (shopWatch: {
    readonly enabled: boolean;
    readonly poe1Enabled?: boolean;
  }): Promise<string> => {
    const dir = await freshDir();
    await writeFile(
      join(dir, 'settings.json'),
      JSON.stringify({
        v: 1,
        trade: {
          poe1League: 'Mercenaries',
          poe2League: 'Dawn',
          ownAccounts: ['Seller1#0001'],
          contact: CONTACT,
        },
        bank: { background: { enabled: true } },
        'shop-watch': shopWatch,
      }),
    );
    const saved = await createSessionStore({ dir, dpapi: fakeDpapi() }).save('fake0session0value');
    expect(saved.ok).toBe(true);
    return dir;
  };

  const POE1 = ['shop-watch-poe1', 'market-watch-poe1', 'sales-watch-poe1'];
  const POE1_SHOP = { enabled: false, poe1Enabled: true } as const;
  const asked = (sent: readonly string[]): void => {
    expect(poe1Trade(sent).length).toBeGreaterThan(0);
  };
  const IGNORES = { policy: 'ignore', unknown: 'run' } as const;

  it(
    'a fresh data folder sends no PoE1 background request in an hour of fake time and every PoE2 job row keeps its name, game and presence',
    async () => {
      const fresh = await hourOf(await freshDir());
      expect(poe1Trade(fresh.sent)).toEqual([]);
      expect(
        fresh.workers
          .filter((row) => POE1.includes(row.name))
          .map((row) => [row.name, row.game, row.enabled, row.lastTick]),
      ).toEqual(POE1.map((name) => [name, 'poe1', false, null]));
      expect(fresh.workers.filter((row) => row.game === 'poe2').map((row) => row.name)).toEqual([
        'ninja-poe2',
        // S37 R7: the PoE2 rates-fallback job.
        'rates-fallback',
        'backup',
        'grading-poe2',
        'shop-watch-poe2',
        'market-watch-poe2',
        'sales-watch-poe2',
      ]);
      expect(
        fresh.specs
          .filter((spec) => spec.name.endsWith('-watch-poe2'))
          .map((spec) => [spec.name, spec.game, spec.presence]),
      ).toEqual([
        ['shop-watch-poe2', 'poe2', IGNORES],
        ['market-watch-poe2', 'poe2', IGNORES],
        ['sales-watch-poe2', 'poe2', IGNORES],
      ]);

      // Everything but the switch set: PoE2's shop is asked, PoE1's never.
      const configured = await hourOf(await configuredDir({ enabled: true }), {
        until: (sent) => {
          expect(sent.some((path) => path.startsWith('/api/trade2/search/'))).toBe(true);
        },
      });
      expect(poe1Trade(configured.sent)).toEqual([]);

      // The control: the one switch on, the same hour asks PoE1's shop, in PoE1's league and path.
      const on = await hourOf(await configuredDir(POE1_SHOP), { until: asked });
      expect(new Set(poe1Trade(on.sent))).toEqual(new Set(['/api/trade/search/Mercenaries']));
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'an enabled shop-watch-poe1 sends nothing in the hour while the overlay reports poe2 running, and asks its shop while it reports poe1 running',
    async () => {
      const paused = await hourOf(await configuredDir(POE1_SHOP), { running: 'poe2' });
      expect(poe1Trade(paused.sent)).toEqual([]);
      const row = paused.workers.find((w) => w.name === 'shop-watch-poe1');
      expect([row?.enabled, row?.lastTick]).toEqual([true, null]);

      const played = await hourOf(await configuredDir(POE1_SHOP), {
        running: 'poe1',
        until: asked,
      });
      expect(poe1Trade(played.sent).length).toBeGreaterThan(0);
    },
    TEST_TIMEOUT_MS,
  );
});
