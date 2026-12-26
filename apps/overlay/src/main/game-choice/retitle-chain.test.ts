// @layer unit. S24 R19b, AC13d (D1 review C1, W4): the same-game restart driven through the production derivation over
// hours of fake-clock time: each overlay process takes its attached title from its start's open windows (gameTitlesOf,
// hostAttach), polls through autoSwitchStarter, restarts through createGameSwitch.restartFor, and the next process gets
// exactly the arguments that relaunch built. Never more than RETITLE_CAP restarts in any RETITLE_WINDOW_MS, and the cap
// line once per window, not per poll.
import { afterEach, describe, expect, it } from 'vitest';
import { fixProfile, hostAttach } from '../host-config.ts';
import { AUTO_SWITCH_MS, autoSwitchStarter } from './auto-switch.ts';
import { gameTitlesOf } from './detect.ts';
import { memoryDisk } from './memory-disk.testkit.ts';
import { RETITLE_CAP, RETITLE_WINDOW_MS } from './retitle.ts';
import { createGameSwitch } from './switch.ts';

const rowOf = (title: string) => [{ image: 'PathOfExileSteam.exe', title }] as const;

type Run = {
  readonly restarts: readonly number[];
  readonly capLines: number;
  readonly polls: number;
};

/** Overlay processes one after another until `endMs`, the game window titled `titleAt(nowMs)`. */
const simulate = (titleAt: (nowMs: number) => string, endMs: number): Run => {
  const clock = { nowMs: 0 };
  const run: { args: readonly string[]; polls: number; capLines: number } = {
    args: ['main.js', '--game=poe2'],
    polls: 0,
    capLines: 0,
  };
  const restarts: number[] = [];
  while (clock.nowMs < endMs) {
    const startList = { ok: true, value: rowOf(titleAt(clock.nowMs)) } as const;
    const attached = hostAttach(
      { windowTitle: 'Path of Exile 2' },
      gameTitlesOf(startList).poe2 ?? null,
    );
    const relaunched: { args: readonly string[] | null } = { args: null };
    const gameSwitch = createGameSwitch({
      profile: 'poe2',
      args: run.args,
      choicePath: 'C:\\data\\overlay-game.json',
      disk: memoryDisk(new Map()),
      relaunch: ({ args }) => {
        relaunched.args = args;
      },
      quit: () => undefined,
      log: () => undefined,
    });
    const timer: { tick: (() => void) | null } = { tick: null };
    autoSwitchStarter({
      asking: () => false,
      answered: () => 0,
      focused: () => false,
      every: (_ms, tick) => {
        timer.tick = tick;
        return () => undefined;
      },
      log: (line) => {
        run.capLines += line.startsWith('retitle: restart cap reached') ? 1 : 0;
      },
      nowMs: () => clock.nowMs,
      windows: () => ({ ok: true, value: rowOf(titleAt(clock.nowMs)) }),
    })({
      switchGame: () => undefined,
      restartFor: gameSwitch.restartFor,
      retitleRecords: gameSwitch.retitleRecords,
      attached: () => attached,
    });
    while (relaunched.args === null && clock.nowMs < endMs) {
      clock.nowMs += AUTO_SWITCH_MS;
      run.polls += 1;
      timer.tick?.();
    }
    if (relaunched.args !== null) {
      restarts.push(clock.nowMs);
      run.args = relaunched.args;
    }
  }
  return { restarts, capLines: run.capLines, polls: run.polls };
};

/** The most restarts inside any window of RETITLE_WINDOW_MS. */
const mostInWindow = (restarts: readonly number[]): number =>
  Math.max(
    0,
    ...restarts.map((at) => restarts.filter((t) => t >= at && t < at + RETITLE_WINDOW_MS).length),
  );

afterEach(() => {
  fixProfile('poe2');
});

describe('same-game restart over hours (D1 review C1)', () => {
  it('two titles alternating at every poll for 3 hours: at most 2 restarts in any 10 minutes, the cap line not per poll', () => {
    const titles = ['Path of Exile 2 (1.0.0)', 'Path of Exile 2 (1.0.1)'] as const;
    const run = simulate((nowMs) => titles[(nowMs / AUTO_SWITCH_MS) % 2] ?? '', 3 * 3_600_000);

    expect(mostInWindow(run.restarts)).toBeLessThanOrEqual(RETITLE_CAP);
    expect(run.restarts.length).toBeGreaterThan(0);
    expect(run.capLines).toBeLessThanOrEqual(run.restarts.length + 1);
    expect(run.polls).toBeGreaterThan(2_000);
  });

  it('a new title every 30 s for 3 hours: at most 2 restarts in any 10 minutes, the cap line once per window', () => {
    const run = simulate(
      (nowMs) => `Path of Exile 2 - area ${String(Math.floor(nowMs / 30_000))}`,
      3 * 3_600_000,
    );

    expect(mostInWindow(run.restarts)).toBeLessThanOrEqual(RETITLE_CAP);
    expect(run.restarts.length).toBeLessThanOrEqual(
      ((3 * 3_600_000) / RETITLE_WINDOW_MS) * RETITLE_CAP,
    );
    expect(run.capLines).toBeLessThanOrEqual(run.restarts.length + 1);
  });
});
