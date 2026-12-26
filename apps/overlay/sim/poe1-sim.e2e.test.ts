// @layer e2e. S24 R3, R23, AC22 (with EW_SIM=1, host only: every window hidden, no focus, no key, the fake daemon): two
// real starts on one temp app-data folder. The second, flagged with the other game, ends before ready on the shared
// single-instance lock: no window, no choice-file write, no presence post; the first keeps its profile and its build.
// S24 R19-R21, AC20 in part: an unflagged hidden start beside hidden fake games titled as the games chooses by the real
// windows, else the last choice, logs its line and writes the choice; the tray's switch from each profile writes the
// other game and relaunches with --game=<other>, and no Electron process naming the run's home remains.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadScaledMs,
  slotPerTest,
  spawnTracked,
  testRunId,
} from '@exile-workbench/config/testing';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  startFakeDaemon,
  type FakeDaemon,
  type FakeHandler,
  type FakeRequest,
} from '../test/fake-daemon.ts';
import { describeError } from '../test/e2e/e2e-support.ts';
import {
  BUILD_MS,
  buildOverlay,
  builtScript,
  CLEANUP_MS,
  launchOverlay,
  START_MS,
  startSecond,
  type E2eGame,
  type OverlayRun,
} from '../test/e2e/overlay-app.ts';
import { holderPids } from '../test/e2e/home-cleanup.ts';
import { expectNothingShown } from '../test/e2e/scenario-support.ts';
import { TRAY_CLICK_MARK } from '../test/e2e/wrapper-main.ts';
import { startFakeGame, type FakeGame } from './fake-game-client.ts';

// lift-verified 2026-11-29 no-restricted-properties "process.env" fires without it
// eslint-disable-next-line no-restricted-properties -- the opt-in flag of the host scenarios and the fake games' environment, read once
const env = process.env;
const SIM = env['EW_SIM'] === '1';
const TEST_MS = loadScaledMs(240_000);
const USER_DATA = { poe1: 'ExileWorkbench-overlay-poe1', poe2: 'ExileWorkbench-overlay' } as const;
const OTHER = { poe1: 'poe2', poe2: 'poe1' } as const satisfies Record<E2eGame, E2eGame>;

/** The fake daemon's routes a start reads, presence kept. */
const routesOf = (presence: FakeRequest[]): Record<string, FakeHandler> => {
  const routes: Record<string, FakeHandler> = {};
  routes['GET /status'] = () => ({ status: 200, body: '{"protocol":1,"ready":true}' });
  routes['GET /trade/data/leagues'] = () => ({ status: 200, body: '[]' });
  routes['GET /trade2/data/leagues'] = () => ({ status: 200, body: '{"result":[]}' });
  routes['GET /trade2/data/items'] = () => ({ status: 200, body: '{"result":[]}' });
  routes['GET /trade2/data/stats'] = () => ({ status: 200, body: '{"result":[]}' });
  routes['POST /game/presence'] = (request) => {
    presence.push(request);
    return { status: 200, body: '{"ok":true}' };
  };
  return routes;
};

const Scripts = z.array(z.string());

describe('PoE1 host scenarios one lock', () => {
  slotPerTest();
  let run: OverlayRun | undefined;
  let daemon: FakeDaemon | undefined;
  let bodyPassed = false;

  beforeAll(async () => {
    if (SIM) {
      expect(await buildOverlay(testRunId())).toBe(0);
    }
  }, BUILD_MS);

  afterEach(async () => {
    try {
      await run?.stop();
      await daemon?.close();
    } catch (e) {
      if (bodyPassed) {
        throw e;
      }
      process.stderr.write(`e2e: cleanup after a failed body also failed: ${describeError(e)}\n`);
    } finally {
      run = undefined;
      daemon = undefined;
      bodyPassed = false;
    }
  }, CLEANUP_MS);

  const firstThenSecond = async (first: E2eGame): Promise<string> => {
    const presence: FakeRequest[] = [];
    daemon = await startFakeDaemon(routesOf(presence));
    run = await launchOverlay(daemon, { game: first });
    const current = run;
    const choice = join(current.home, 'Local', 'ExileWorkbench', 'overlay-game.json');
    await vi.waitFor(
      () => {
        expect(readFileSync(choice, 'utf8')).toContain(`"game":"${first}"`);
      },
      { timeout: START_MS, interval: 250 },
    );
    const written = { text: readFileSync(choice, 'utf8'), at: statSync(choice).mtimeMs };
    const posted = presence.length;

    const second = await startSecond(current, OTHER[first]);

    expect(second.windows).toBe(0);
    expect(second.stderr).not.toContain('DevTools listening');
    expect({ text: readFileSync(choice, 'utf8'), at: statSync(choice).mtimeMs }).toEqual(written);
    expect(presence).toHaveLength(posted);
    // The first keeps its profile: its folder, its build in the page.
    expect(existsSync(join(current.roaming, USER_DATA[first]))).toBe(true);
    const scripts = Scripts.parse(
      await current.cdp.evaluate(
        "[...document.querySelectorAll('script[src]')].map((s) => s.getAttribute('src'))",
      ),
    );
    expect(scripts.some((src) => src.endsWith(builtScript(first)))).toBe(true);
    await expectNothingShown(current);
    return `first ${first} kept, second --game=${OTHER[first]} exit ${String(second.code)} with 0 windows`;
  };

  it.skipIf(!SIM)(
    'a hidden --game=poe1 start and a second --game=poe2 start on one temp app-data folder: the second exits before ready with no window, no choice-file write and no presence post, the first keeps poe1 and serves main/dist/poe1, and the same with the profiles swapped',
    async () => {
      const lines = [await firstThenSecond('poe1')];
      await run?.stop();
      await daemon?.close();
      run = undefined;
      daemon = undefined;
      lines.push(await firstThenSecond('poe2'));
      process.stderr.write(`e2e evidence poe1-sim one lock: ${lines.join('; ')}\n`);
      bodyPassed = true;
    },
    TEST_MS,
  );
});

const ELECTRON = join(
  fileURLToPath(new URL('../', import.meta.url)),
  'node_modules',
  'electron',
  'dist',
  'electron.exe',
);
const TITLES = { poe1: 'Path of Exile', poe2: 'Path of Exile 2' } as const satisfies Record<
  E2eGame,
  string
>;

type ChoiceCase = {
  readonly name: string;
  readonly running: readonly E2eGame[];
  readonly last: E2eGame | null;
  readonly line: string;
  readonly profile: E2eGame;
  /** The first start's question (the wrapper's stubbed box answers its first button, PoE1). */
  readonly asked?: true;
};

// R21: the one running game, else the last choice, else poe1 asked once; the plan line names flag, running,
// last (none with no choice file) and the result.
const CASES = [
  {
    name: 'silent poe1',
    running: ['poe1'],
    last: null,
    line: 'flag=none running=poe1 last=none -> poe1',
    profile: 'poe1',
  },
  {
    name: 'silent poe2',
    running: ['poe2'],
    last: null,
    line: 'flag=none running=poe2 last=none -> poe2',
    profile: 'poe2',
  },
  {
    name: 'neither with no choice file asks',
    running: [],
    last: null,
    line: 'flag=none running=neither last=none -> poe1, asking PoE1 or PoE2 once',
    profile: 'poe1',
    asked: true,
  },
  {
    name: 'neither with a last choice',
    running: [],
    last: 'poe2',
    line: 'flag=none running=neither last=poe2 -> poe2',
    profile: 'poe2',
  },
  {
    name: 'both',
    running: ['poe1', 'poe2'],
    last: 'poe2',
    line: 'flag=none running=both last=poe2 -> poe2',
    profile: 'poe2',
  },
] as const satisfies readonly ChoiceCase[];

describe('PoE1 host scenarios', () => {
  slotPerTest();
  let run: OverlayRun | undefined;
  let daemon: FakeDaemon | undefined;
  const games: FakeGame[] = [];

  beforeAll(async () => {
    if (SIM) {
      expect(await buildOverlay(testRunId())).toBe(0);
    }
  }, BUILD_MS);

  afterEach(async () => {
    await run?.stop();
    await daemon?.close();
    await Promise.all(games.splice(0).map(async (g) => g.stop()));
    run = undefined;
    daemon = undefined;
  }, CLEANUP_MS);

  it.skipIf(!SIM)(
    'silent poe1, silent poe2, neither with no choice file (asked once), neither with a last choice and both choose by the real windows and the last choice, log the plan line and write the choice',
    async () => {
      const seen: string[] = [];
      for (const c of CASES) {
        for (const game of c.running) {
          games.push(
            await startFakeGame({
              spawn: spawnTracked,
              electron: ELECTRON,
              title: TITLES[game],
              itemText: 'Rarity: Normal',
              bounds: { x: 0, y: 0, width: 320, height: 240 },
              hidden: true,
              env,
            }),
          );
        }
        daemon = await startFakeDaemon(routesOf([]));
        run = await launchOverlay(daemon, {
          game: null,
          ...(c.last === null ? {} : { lastChoice: c.last }),
        });
        const current = run;
        await vi.waitFor(
          () => {
            expect(current.mainLog(), c.name).toContain(`game-choice: ${c.line}`);
            // The asked start writes its choice only after the answer: its answer line comes first.
            expect(current.mainLog(), c.name).toContain(
              'asked' in c ? 'game-choice: asked PoE1 or PoE2: poe1' : `game-choice: ${c.line}`,
            );
          },
          { timeout: START_MS, interval: 250 },
        );
        const choice = join(current.home, 'Local', 'ExileWorkbench', 'overlay-game.json');
        expect(readFileSync(choice, 'utf8'), c.name).toContain(`"game":"${c.profile}"`);
        expect(existsSync(join(current.roaming, USER_DATA[c.profile])), c.name).toBe(true);
        await expectNothingShown(current, { game: c.profile });
        const { notices } = await current.audit();
        expect(notices, c.name).toEqual('asked' in c ? ['Which game do you play?'] : []);
        seen.push(`${c.name}: ${c.line}`);
        await current.stop();
        await daemon.close();
        await Promise.all(games.splice(0).map(async (g) => g.stop()));
        run = undefined;
        daemon = undefined;
      }
      process.stderr.write(`e2e evidence poe1-sim choice: ${seen.join('; ')}\n`);
    },
    TEST_MS,
  );
});

const SWITCH_LABEL = { poe1: 'Switch to PoE2', poe2: 'Switch to PoE1' } as const satisfies Record<
  E2eGame,
  string
>;

describe('PoE1 host scenarios switch', () => {
  slotPerTest();
  let run: OverlayRun | undefined;
  let daemon: FakeDaemon | undefined;

  beforeAll(async () => {
    if (SIM) {
      expect(await buildOverlay(testRunId())).toBe(0);
    }
  }, BUILD_MS);

  afterEach(async () => {
    await run?.stop();
    await daemon?.close();
    run = undefined;
    daemon = undefined;
  }, CLEANUP_MS);

  it.skipIf(!SIM)(
    "the tray's switch from poe1 and from poe2 writes the other game, relaunches with --game=<other> on the same folders, and no Electron process naming the run's home remains",
    async () => {
      const seen: string[] = [];
      for (const first of ['poe1', 'poe2'] as const) {
        const other = OTHER[first];
        daemon = await startFakeDaemon(routesOf([]));
        run = await launchOverlay(daemon, { game: first });
        const current = run;
        const choice = join(current.home, 'Local', 'ExileWorkbench', 'overlay-game.json');
        await vi.waitFor(
          () => {
            expect(readFileSync(choice, 'utf8')).toContain(`"game":"${first}"`);
          },
          { timeout: START_MS, interval: 250 },
        );
        await expectNothingShown(current, { game: first });

        await current.cdp.evaluate(
          `console.log(${JSON.stringify(TRAY_CLICK_MARK + SWITCH_LABEL[first])})`,
        );

        // The switching instance exits (D-S24F-2: a quit re-asked inside will-quit was ignored and it never did), then
        // the relaunched one runs the same wrapper on the same folders: its start's plan line is the proof. It exits 0:
        // the 134 D-S24F-2 saw once did not come back in 17 switches (D-TAILS-11), so a code asserted turns it red.
        await vi.waitFor(
          () => {
            expect(current.exitCode()).not.toBeNull();
          },
          { timeout: START_MS, interval: 250 },
        );
        expect(current.exitCode()).toBe(0);
        await vi.waitFor(
          () => {
            const log = current.mainLog();
            expect(log).toContain(`game-choice: switch ${first} -> ${other}, relaunch`);
            expect(log).toContain(`game-choice: flag=${other} `);
          },
          { timeout: START_MS, interval: 250 },
        );
        expect(readFileSync(choice, 'utf8')).toContain(`"game":"${other}"`);
        expect(existsSync(join(current.roaming, USER_DATA[other]))).toBe(true);

        await current.stop();
        await daemon.close();
        run = undefined;
        daemon = undefined;
        const left = await holderPids(current.home, current.electronExe);
        expect(left).toEqual({ ok: true, value: [] });
        seen.push(`${first} -> ${other} relaunched, none left`);
      }
      process.stderr.write(`e2e evidence poe1-sim switch: ${seen.join('; ')}\n`);
    },
    TEST_MS,
  );
  it.skipIf(!SIM)(
    'a poe1 start beside no game switches by itself when a hidden fake PoE2 window alone appears: one auto-switch line, the tray switch relaunches with --game=poe2, the instance exits 0 and none is left',
    async () => {
      const games: FakeGame[] = [];
      daemon = await startFakeDaemon(routesOf([]));
      run = await launchOverlay(daemon, { game: null, lastChoice: 'poe1' });
      const current = run;
      const choice = join(current.home, 'Local', 'ExileWorkbench', 'overlay-game.json');
      await vi.waitFor(
        () => {
          expect(current.mainLog()).toContain(
            'game-choice: flag=none running=neither last=poe1 -> poe1',
          );
        },
        { timeout: START_MS, interval: 250 },
      );
      try {
        games.push(
          await startFakeGame({
            spawn: spawnTracked,
            electron: ELECTRON,
            title: TITLES.poe2,
            itemText: 'Rarity: Normal',
            bounds: { x: 0, y: 0, width: 320, height: 240 },
            hidden: true,
            env,
          }),
        );
        await vi.waitFor(
          () => {
            expect(current.exitCode()).not.toBeNull();
          },
          { timeout: START_MS, interval: 250 },
        );
        expect(current.exitCode()).toBe(0);
        await vi.waitFor(
          () => {
            const log = current.mainLog();
            expect(log).toContain('auto-switch: running=poe2, poe1 not running -> switch to poe2');
            expect(log).toContain('game-choice: switch poe1 -> poe2, relaunch');
            expect(log).toContain('game-choice: flag=poe2 running=poe2 ');
          },
          { timeout: START_MS, interval: 250 },
        );
        expect(readFileSync(choice, 'utf8')).toContain('"game":"poe2"');
        await current.stop();
        await daemon.close();
        run = undefined;
        daemon = undefined;
        expect(await holderPids(current.home, current.electronExe)).toEqual({
          ok: true,
          value: [],
        });
        process.stderr.write(
          'e2e evidence poe1-sim auto-switch: poe1 -> poe2 by itself, exit 0, none left\n',
        );
      } finally {
        await Promise.all(games.splice(0).map(async (g) => g.stop()));
      }
    },
    TEST_MS,
  );
});
