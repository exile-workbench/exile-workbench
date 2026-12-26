// The automatic game switch (S24 R22 amended): every 5000 ms the open windows decide, and the overlay switches
// through the tray's switch only when exactly the other game's window runs and its own does not, never while a price
// check is in flight or an overlay window is focused (deferred until idle). One log line per changed decision. When the
// own game's window shows a title the host does not wait for, the same path restarts the same game (S24 R19b, retitle.ts).
// Exports AUTO_SWITCH_MS, autoSwitchDecision, startAutoSwitch, autoSwitchStarter, createAutoSwitchSlot, AutoSwitchTarget.
import type { Clock } from '../../adapters/clock.ts';
import { currentProfile, type GameProfile } from '../host-config.ts';
import {
  gameTitlesOf,
  runningOf,
  windowNotesOf,
  type OpenWindows,
  type Running,
} from './detect.ts';
import { retitleDecision, type Attached, type Retitle, type RetitleRecord } from './retitle.ts';
import { otherOf } from './switch.ts';

export const AUTO_SWITCH_MS = 5000;

type Decision = 'stay' | 'defer' | 'switch';

/** Only the other game alone switches: both open, neither or an unread list keep this profile, so nothing flaps. */
export const autoSwitchDecision = (
  profile: GameProfile,
  running: Running,
  busy: string | null,
): Decision => {
  if (running !== otherOf(profile)) {
    return 'stay';
  }
  return busy === null ? 'switch' : 'defer';
};

const lineOf = (
  decision: Decision,
  at: { readonly profile: GameProfile; readonly running: Running; readonly busy: string | null },
): string => {
  const other = otherOf(at.profile);
  switch (decision) {
    case 'switch':
      return `auto-switch: running=${at.running}, ${at.profile} not running -> switch to ${other}`;
    case 'defer':
      return `auto-switch: running=${at.running} -> switch to ${other} deferred: ${at.busy ?? ''}`;
    case 'stay':
      return `auto-switch: running=${at.running} -> stay ${at.profile}`;
  }
};

/** The game window titles of the last list the poll read (S24 R19b): none for an unread list. */
type SeenTitles = { titles: Partial<Readonly<Record<GameProfile, string>>> };

/** The poll's detection: an unread window list reads unknown (stay), logged the first time only, not every 5 s. */
const pollDetect = (
  windows: OpenWindows,
  log: (line: string) => void,
  onTitles: (titles: SeenTitles['titles']) => void,
): (() => Running) => {
  const state = { failed: false };
  const noted = new Set<string>();
  return () => {
    const list = windows();
    onTitles(gameTitlesOf(list));
    for (const note of windowNotesOf(list).filter((line) => !noted.has(line))) {
      noted.add(note);
      log(`auto-switch: ${note}`);
    }
    return runningOf(list, (line) => {
      if (!state.failed) {
        state.failed = true;
        log(line);
      }
    });
  };
};

/** How long after a price answer the panel may still be open: APT's hold panel takes no focus (S24 R19b review W1). */
const ANSWER_HOLD_MS = 30_000;

/**
 * Why a switch or restart waits: an /ew/price ask in flight, a price answered within ANSWER_HOLD_MS, else a focused
 * overlay window. APT's default hold panel takes no focus (`focusOverlay: false`), so the answer's time stands in for it
 * (review W3, D1 review W1); the poll sees a new answer at its next tick, at most AUTO_SWITCH_MS late.
 */
const busyOf = (deps: {
  readonly asking: () => boolean;
  readonly answered: () => number;
  readonly focused: () => boolean;
  readonly nowMs: () => number;
}): (() => string | null) => {
  const last = { count: deps.answered(), atMs: Number.NEGATIVE_INFINITY };
  return () => {
    if (deps.asking()) {
      return 'a price check is in flight';
    }
    const count = deps.answered();
    const now = deps.nowMs();
    if (count !== last.count) {
      last.count = count;
      last.atMs = now;
    }
    if (now - last.atMs < ANSWER_HOLD_MS) {
      return 'a price answer was shown in the last 30 s';
    }
    return deps.focused() ? 'the panel is open' : null;
  };
};

type AutoSwitchDeps = {
  readonly profile: GameProfile;
  /** runningOf over the open windows (detect.ts). */
  readonly detect: () => Running;
  /** Why a switch must wait now (a price check in flight, the panel open), null when idle. */
  readonly busy: () => string | null;
  /** The tray's switch (switch.ts): writes the other game, relaunches with --game=<other>, quits. */
  readonly switchGame: () => void;
  readonly every: Clock['every'];
  readonly log: (line: string) => void;
  /** S24 R19b: the same-game restart for a renamed window, asked only when the switch decision is stay. */
  readonly retitle?: {
    readonly decide: (busy: string | null) => Retitle;
    readonly restart: (title: string) => void;
  };
};

const capLine = (title: string): string =>
  `retitle: restart cap reached, "${title}" not attached; set windowTitle in settings`;

/** One tick's outcome: the decision key (a line when it changes) and what runs, null for nothing. */
type Step = {
  readonly key: string;
  readonly line: string;
  readonly act: (() => void) | null;
  /** A line logged once per value, leaving the decision key alone (the restart cap: once per window, not per poll). */
  readonly once?: string;
};

/** S24 R19b's step: a restart of the same game for a renamed window, or its deferral, logged as the switch's are. */
const retitleStep = (
  profile: GameProfile,
  retitle: Exclude<Retitle, { kind: 'none' }>,
  restart: (title: string) => void,
): Step => {
  if (retitle.kind === 'capped') {
    return {
      key: '',
      line: capLine(retitle.title),
      act: null,
      once: String(retitle.untilMs),
    };
  }
  const at = `auto-switch: the ${profile} window is titled "${retitle.title}"`;
  return retitle.kind === 'defer'
    ? {
        key: `retitle defer: ${retitle.busy}`,
        line: `${at} -> restart ${profile} deferred: ${retitle.busy}`,
        act: null,
      }
    : {
        key: 'retitle',
        line: `${at}, the host waits for "${retitle.from}" -> restart ${profile}`,
        act: () => {
          restart(retitle.title);
        },
      };
};

/** The switch decision first; only a stay asks the same-game restart. */
const stepOf = (deps: AutoSwitchDeps, running: Running, busy: string | null): Step => {
  const decision = autoSwitchDecision(deps.profile, running, busy);
  const retitle = decision === 'stay' ? deps.retitle?.decide(busy) : undefined;
  if (deps.retitle !== undefined && retitle !== undefined && retitle.kind !== 'none') {
    return retitleStep(deps.profile, retitle, deps.retitle.restart);
  }
  return {
    key: decision === 'defer' ? `defer: ${busy ?? ''}` : decision,
    line: lineOf(decision, { profile: deps.profile, running, busy }),
    act: decision === 'switch' ? deps.switchGame : null,
  };
};

/** Starts the poll; the returned stop ends it (quit). A switch ends it too: the relaunch takes over. */
export const startAutoSwitch = (deps: AutoSwitchDeps): (() => void) => {
  // The last decision with a deferral's reason: a line is logged when either changes, never on every tick.
  const state: { done: boolean; last: string; once: string | null } = {
    done: false,
    last: 'stay',
    once: null,
  };
  const tick = (): void => {
    if (state.done) {
      return;
    }
    const step = stepOf(deps, deps.detect(), deps.busy());
    if (step.once !== undefined) {
      if (step.once !== state.once) {
        state.once = step.once;
        deps.log(step.line);
      }
      return;
    }
    if (step.key !== state.last) {
      deps.log(step.line);
    }
    state.last = step.key;
    if (step.act !== null) {
      stop();
      step.act();
    }
  };
  const cancel = deps.every(AUTO_SWITCH_MS, tick);
  const stop = (): void => {
    state.done = true;
    cancel();
  };
  return stop;
};

type Poll = Pick<Parameters<typeof startAutoSwitch>[0], 'every' | 'log'>;

/** What the poll acts through: the tray's switch, and for S24 R19b the same-game restart and what the host attached to. */
export type AutoSwitchTarget = {
  readonly switchGame: () => void;
  readonly restartFor?: (title: string, nowMs: number) => void;
  readonly retitleRecords?: (nowMs: number) => readonly RetitleRecord[];
  /** The title the host attached to and whether it is the user's own setting; null before the host config came. */
  readonly attached?: () => Attached | null;
};

/** The mount's starter: the poll over the open windows, busy on an /ew/price ask or a focused overlay window. */
export const autoSwitchStarter =
  (
    deps: Poll & {
      readonly asking: () => boolean;
      /** How many /ew/price asks were answered so far (ew-routes). */
      readonly answered: () => number;
      readonly focused: () => boolean;
      readonly nowMs: () => number;
      readonly windows: OpenWindows;
    },
  ) =>
  (target: AutoSwitchTarget): (() => void) => {
    const profile = currentProfile();
    const seen: SeenTitles = { titles: {} };
    const { restartFor } = target;
    return startAutoSwitch({
      profile,
      detect: pollDetect(deps.windows, deps.log, (titles) => {
        seen.titles = titles;
      }),
      busy: busyOf(deps),
      switchGame: target.switchGame,
      every: deps.every,
      log: deps.log,
      ...(restartFor === undefined
        ? {}
        : {
            retitle: {
              decide: (busy: string | null): Retitle =>
                retitleDecision({
                  attached: target.attached?.() ?? null,
                  seen: seen.titles[profile],
                  records: target.retitleRecords?.(deps.nowMs()) ?? [],
                  busy,
                }),
              restart: (title: string): void => {
                restartFor(title, deps.nowMs());
              },
            },
          }),
    });
  };

type Started = { readonly autoSwitch: (target: AutoSwitchTarget) => () => void };
type Taken = {
  readonly gameSwitch: AutoSwitchTarget;
  readonly asked: Promise<void> | null;
};

/**
 * The mount's hold on the auto-switch (review W1): it starts once the start ran and the first start's question
 * settled, never after the quit began; the quit stops it synchronously and waits for neither, so an open question never
 * holds the quit up. A refused start or a start that threw starts none.
 */
export const createAutoSwitchSlot = () => {
  const state: { quitting: boolean; stop: (() => void) | null } = { quitting: false, stop: null };
  return {
    quitting: (): boolean => state.quitting,
    startAfter: (started: Promise<Started>, taken: Taken | null): void => {
      if (taken === null) {
        return;
      }
      void Promise.all([started, taken.asked]).then(
        ([s]) => {
          if (!state.quitting) {
            state.stop = s.autoSwitch(taken.gameSwitch);
          }
        },
        () => undefined,
      );
    },
    quit: (): void => {
      state.quitting = true;
      state.stop?.();
      state.stop = null;
    },
  };
};

export type AutoSwitchSlot = ReturnType<typeof createAutoSwitchSlot>;
