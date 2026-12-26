// @layer unit. (S24 R22 amended): every 5 s the open windows decide; the overlay switches only when exactly
// the other game runs and its own does not, never while a price check is in flight or the panel is open (deferred until
// idle), one log line per decision, through the tray's switch. Fake detection, clock and switch.
import type { Result } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type { OpenWindow, Running } from './detect.ts';
import { retitleRecords, type Attached } from './retitle.ts';
import { retitleArgs } from './switch.ts';
import {
  AUTO_SWITCH_MS,
  autoSwitchDecision,
  autoSwitchStarter,
  type AutoSwitchTarget,
  createAutoSwitchSlot,
  startAutoSwitch,
} from './auto-switch.ts';

/** Lets the slot's promises settle: a few microtask turns, no timer. */
const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 8; turn += 1) {
    await Promise.resolve();
  }
};

/** Runs `count` intervals by hand. */
const ticksOf =
  (timer: { readonly tick: (() => void) | null }) =>
  (count: number): void => {
    for (let i = 0; i < count; i += 1) {
      timer.tick?.();
    }
  };

/** A poller over fakes: `ticks` runs the interval by hand, each detection answering the next of `seen`. */
const pollerOf = (options: {
  readonly profile: 'poe1' | 'poe2';
  readonly seen: readonly Running[];
  readonly busy?: readonly (string | null)[];
}) => {
  const lines: string[] = [];
  const switches: string[] = [];
  const timer: { tick: (() => void) | null; ms: number | null; stopped: boolean } = {
    tick: null,
    ms: null,
    stopped: false,
  };
  const seen = [...options.seen];
  const busy = [...(options.busy ?? [])];
  const stop = startAutoSwitch({
    profile: options.profile,
    detect: () => seen.shift() ?? 'neither',
    busy: () => busy.shift() ?? null,
    switchGame: () => switches.push('switch'),
    every: (ms, tick) => {
      timer.ms = ms;
      timer.tick = tick;
      return () => {
        timer.stopped = true;
      };
    },
    log: (line) => lines.push(line),
  });
  return { lines, switches, timer, stop, ticks: ticksOf(timer) };
};

describe('auto-switch decision', () => {
  it('under poe1 only poe2 alone switches, deferred while busy; poe1, both, neither and unknown stay; and the same mirrored under poe2', () => {
    const all = [
      'poe1',
      'poe2',
      'both',
      'neither',
      'unknown',
    ] as const satisfies readonly Running[];

    const poe1 = all.map((running) => autoSwitchDecision('poe1', running, null));
    const poe2 = all.map((running) => autoSwitchDecision('poe2', running, null));
    const busy = [
      autoSwitchDecision('poe1', 'poe2', 'the panel is open'),
      autoSwitchDecision('poe1', 'both', 'the panel is open'),
    ];

    expect({ poe1, poe2, busy }).toEqual({
      poe1: ['stay', 'switch', 'stay', 'stay', 'stay'],
      poe2: ['switch', 'stay', 'stay', 'stay', 'stay'],
      busy: ['defer', 'stay'],
    });
  });
});

describe('auto-switch poller', () => {
  it('polls every 5000 ms, stays silent while nothing changes, and switches once with one line when poe2 alone appears under poe1, then stops polling', () => {
    const poller = pollerOf({ profile: 'poe1', seen: ['neither', 'poe1', 'poe2', 'poe2'] });

    poller.ticks(4);

    expect(AUTO_SWITCH_MS).toBe(5000);
    expect(poller.timer.ms).toBe(5000);
    expect(poller.switches).toEqual(['switch']);
    expect(poller.lines).toEqual(['auto-switch: running=poe2, poe1 not running -> switch to poe2']);
    expect(poller.timer.stopped).toBe(true);
  });

  it('a price check in flight, then the open panel, defer with one line each, and the switch runs on the first idle tick', () => {
    const poller = pollerOf({
      profile: 'poe1',
      seen: ['poe2', 'poe2', 'poe2', 'poe2'],
      busy: ['a price check is in flight', 'a price check is in flight', 'the panel is open', null],
    });

    poller.ticks(4);

    expect(poller.lines).toEqual([
      'auto-switch: running=poe2 -> switch to poe2 deferred: a price check is in flight',
      'auto-switch: running=poe2 -> switch to poe2 deferred: the panel is open',
      'auto-switch: running=poe2, poe1 not running -> switch to poe2',
    ]);
    expect(poller.switches).toEqual(['switch']);
  });

  it('both games open never switch and a deferral ended by the own game coming back logs the stay; a stopped poller switches nothing', () => {
    const both = pollerOf({
      profile: 'poe2',
      seen: ['both', 'poe1', 'both'],
      busy: [null, 'the panel is open', null],
    });
    const stopped = pollerOf({ profile: 'poe1', seen: ['poe2'] });

    both.ticks(3);
    stopped.stop();
    stopped.ticks(1);

    expect(both.switches).toEqual([]);
    expect(both.lines).toEqual([
      'auto-switch: running=poe1 -> switch to poe1 deferred: the panel is open',
      'auto-switch: running=both -> stay poe2',
    ]);
    expect(stopped.switches).toEqual([]);
  });
});

/** The started overlay's auto-switch over a fake interval: counts the polls started and their stops. */
const startedFake = () => {
  const stops: string[] = [];
  const polls = { started: 0 };
  const started = {
    autoSwitch: ({ switchGame }: AutoSwitchTarget) => {
      polls.started += 1;
      return startAutoSwitch({
        profile: 'poe1',
        detect: () => 'neither',
        busy: () => null,
        switchGame,
        every: () => () => {
          stops.push('stopped');
        },
        log: () => undefined,
      });
    },
  };
  return { started, stops, polls };
};

const TAKEN = { gameSwitch: { switchGame: () => undefined }, asked: null } as const;

describe('auto-switch slot (review W1)', () => {
  it('the quit stops a running poll at once, synchronously', async () => {
    const slot = createAutoSwitchSlot();
    const fake = startedFake();
    slot.startAfter(Promise.resolve(fake.started), TAKEN);
    await settle();

    slot.quit();

    expect([fake.polls.started, fake.stops, slot.quitting()]).toEqual([1, ['stopped'], true]);
  });

  it('a quit while the first-start question is open waits for nothing, and the answer that follows starts no poll', async () => {
    const slot = createAutoSwitchSlot();
    const fake = startedFake();
    const asked = Promise.withResolvers<undefined>();
    slot.startAfter(Promise.resolve(fake.started), { ...TAKEN, asked: asked.promise });

    slot.quit();
    asked.resolve(undefined);
    await settle();

    expect([fake.polls.started, fake.stops]).toEqual([0, []]);
  });
});

const rowOf = (image: string, title: string) => [{ image, title }] as const;
const SUFFIXED = 'Path of Exile 2 (1.0.0)';
const PLAIN = 'Path of Exile 2';

/** The mount's starter over a fake window list, clock and switch; the profile is poe2 (the process default). */
const retitlePoller = (options: {
  readonly lists: readonly Result<readonly OpenWindow[], string>[];
  readonly attached?: Attached | null;
  /** This process's arguments: the restart records a relaunch carried (retitleArgs). */
  readonly args?: readonly string[];
  readonly answered?: readonly number[];
  readonly nowMs?: () => number;
  readonly focused?: readonly boolean[];
}) => {
  const lines: string[] = [];
  const calls: string[] = [];
  const timer: { tick: (() => void) | null } = { tick: null };
  const lists = [...options.lists];
  const focused = [...(options.focused ?? [])];
  const answered = [...(options.answered ?? [])];
  autoSwitchStarter({
    asking: () => false,
    answered: () => (answered.length > 1 ? (answered.shift() ?? 0) : (answered[0] ?? 0)),
    focused: () => focused.shift() ?? false,
    every: (_ms, tick) => {
      timer.tick = tick;
      return () => calls.push('stopped');
    },
    log: (line) => lines.push(line),
    nowMs: options.nowMs ?? (() => 1_000_000),
    windows: () => lists.shift() ?? { ok: true, value: [] },
  })({
    switchGame: () => calls.push('switch'),
    restartFor: (title, nowMs) => calls.push(`restart ${title} at ${String(nowMs)}`),
    retitleRecords: (nowMs) => retitleRecords(options.args ?? [], nowMs),
    attached: () =>
      options.attached === undefined ? { title: PLAIN, own: false } : options.attached,
  });
  return { lines, calls, ticks: ticksOf(timer) };
};

describe('same-game restart for a renamed window (S24 R19b)', () => {
  it('the game started after the overlay with a suffixed title restarts the same game once, the poll stopped', () => {
    const poll = retitlePoller({
      lists: [
        { ok: true, value: [] },
        { ok: true, value: rowOf('PathOfExileSteam.exe', SUFFIXED) },
      ],
    });

    poll.ticks(3);

    expect(poll.calls).toEqual(['stopped', `restart ${SUFFIXED} at 1000000`]);
    expect(poll.lines).toEqual([
      `auto-switch: the poe2 window is titled "${SUFFIXED}", the host waits for "${PLAIN}" -> restart poe2`,
    ]);
  });

  it('the plain title the host waits for, a title already restarted for, and the user own setting restart nothing and log nothing', () => {
    const plain = retitlePoller({
      lists: [{ ok: true, value: rowOf('PathOfExileSteam.exe', PLAIN) }],
    });
    const recent = retitlePoller({
      lists: [{ ok: true, value: rowOf('PathOfExileSteam.exe', SUFFIXED) }],
      args: retitleArgs(['main.js'], 'poe2', { atMs: 999_000, title: SUFFIXED }),
    });
    const own = retitlePoller({
      lists: [{ ok: true, value: rowOf('PathOfExileSteam.exe', SUFFIXED) }],
      attached: { title: 'My PoE2 window', own: true },
    });
    const unconfigured = retitlePoller({
      lists: [{ ok: true, value: rowOf('PathOfExileSteam.exe', SUFFIXED) }],
      attached: null,
    });

    plain.ticks(2);
    recent.ticks(2);
    own.ticks(2);
    unconfigured.ticks(2);

    for (const poll of [plain, recent, own, unconfigured]) {
      expect([poll.calls, poll.lines]).toEqual([[], []]);
    }
  });

  it('a failed list read and a non-game window with the suffixed title restart nothing', () => {
    const failed = retitlePoller({ lists: [{ ok: false, error: 'EnumWindows failed' }] });
    const explorer = retitlePoller({
      lists: [{ ok: true, value: rowOf('explorer.exe', SUFFIXED) }],
    });

    failed.ticks(2);
    explorer.ticks(2);

    expect([failed.calls, explorer.calls, explorer.lines]).toEqual([[], [], []]);
    expect(failed.lines).toEqual([
      'game-choice: the open windows could not be read, running=unknown: EnumWindows failed',
    ]);
  });

  it('an open panel defers the restart as it defers a switch, and the restart follows once idle', () => {
    const game = { ok: true, value: rowOf('PathOfExileSteam.exe', SUFFIXED) } as const;
    const poll = retitlePoller({ lists: [game, game, game], focused: [true, true, false] });

    poll.ticks(2);
    expect(poll.calls).toEqual([]);
    poll.ticks(1);

    expect(poll.calls).toEqual(['stopped', `restart ${SUFFIXED} at 1000000`]);
    expect(poll.lines).toEqual([
      `auto-switch: the poe2 window is titled "${SUFFIXED}" -> restart poe2 deferred: the panel is open`,
      `auto-switch: the poe2 window is titled "${SUFFIXED}", the host waits for "${PLAIN}" -> restart poe2`,
    ]);
  });

  it('W1: a price answered within the last 30 s defers the restart (the hold panel takes no focus), and it runs on the first idle poll', () => {
    const game = { ok: true, value: rowOf('PathOfExileSteam.exe', SUFFIXED) } as const;
    const clock = { nowMs: 0 };
    const poll = retitlePoller({
      lists: Array.from({ length: 12 }, () => game),
      answered: [0, 1],
      nowMs: () => clock.nowMs,
    });

    for (let i = 0; i < 12 && !poll.calls.includes('stopped'); i += 1) {
      clock.nowMs += AUTO_SWITCH_MS;
      poll.ticks(1);
    }

    expect(poll.calls).toEqual(['stopped', `restart ${SUFFIXED} at 35000`]);
    expect(poll.lines[0]).toBe(
      `auto-switch: the poe2 window is titled "${SUFFIXED}" -> restart poe2 deferred: a price answer was shown in the last 30 s`,
    );
  });

  it('W2: an unlisted image titled with the game name and a suffix restarts nothing and says so once', () => {
    const epic = { ok: true, value: rowOf('PathOfExileEGS.exe', SUFFIXED) } as const;
    const poll = retitlePoller({ lists: [epic, epic, epic] });

    poll.ticks(3);

    expect([poll.calls, poll.lines]).toEqual([
      [],
      [
        `auto-switch: PathOfExileEGS.exe titled "${SUFFIXED}" is not a known client image: not attached, set windowTitle`,
      ],
    ]);
  });

  it('C1: at the restart cap the window stays unattached with one line, not one per poll', () => {
    const game = { ok: true, value: rowOf('PathOfExileSteam.exe', SUFFIXED) } as const;
    const args = retitleArgs(
      retitleArgs(['main.js'], 'poe2', { atMs: 990_000, title: 'Path of Exile 2 (a)' }),
      'poe2',
      { atMs: 995_000, title: 'Path of Exile 2 (b)' },
    );
    const poll = retitlePoller({ lists: [game, game, game, game], args });

    poll.ticks(4);

    expect([poll.calls, poll.lines]).toEqual([
      [],
      [`retitle: restart cap reached, "${SUFFIXED}" not attached; set windowTitle in settings`],
    ]);
  });
});
