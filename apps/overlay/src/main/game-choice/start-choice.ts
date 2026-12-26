// The start's game choice (S24 R3, R20-R23), run by mount.ts's afterLock once APT's single-instance lock is held: the
// profile from the flag, the running game or the last choice, the choice written, the profile fixed, a PoE1 start's
// own user-data folder, and the tray's switch; a first start with no choice file and no single game asks PoE1 or PoE2 once
// after ready. Exports takeProfile, createLineSink, gameOfAnswer, gameQuestion, StartPorts, ChoiceHost.
import { join } from 'node:path';
import type { Result } from '@exile-workbench/contracts';
import type { App, MessageBoxOptions } from 'electron';
import { messageOf } from '../error-text.ts';
import { fixProfile, GAME_WINDOW_NAMES, type GameProfile } from '../host-config.ts';
import { setTraySwitch } from '../launcher/tray-actions.ts';
import {
  choicePathOf,
  flagOf,
  lastChoice,
  startPlan,
  writeChoice,
  type ChoiceDisk,
} from './choice.ts';
import { gameTitlesOf, runningOf, windowNotesOf, type OpenWindows } from './detect.ts';
import { createGameSwitch } from './switch.ts';

const POE1_USER_DATA_FOLDER = 'ExileWorkbench-overlay-poe1';

/** What the start's choice and the old-overlay check read: mount's are real, a test's fakes. */
export type StartPorts = {
  /** `process.argv.slice(1)`: the `--game=` flag, and what a switch relaunches with. */
  readonly args: readonly string[];
  /** The open windows: the start's choice reads them before ready, the auto-switch every 5000 ms after it. */
  readonly windows: OpenWindows;
  readonly disk: ChoiceDisk;
  /** The old-overlay check's process list (S6 R28). */
  readonly processes: () => Promise<Result<string, string>>;
  /** The PoE1 or PoE2 question, asked after ready (Electron's dialog refuses before it); null = closed. */
  readonly askGame: () => Promise<GameProfile | null>;
};

/** The question's box: PoE1 first and default; Esc or the close button answers the cancel id, past both buttons. */
export const gameQuestion = (): MessageBoxOptions => ({
  type: 'question',
  title: 'Exile Workbench',
  message: 'Which game do you play?',
  detail: 'The overlay remembers the answer. Later starts follow the running game.',
  buttons: ['PoE1', 'PoE2'],
  defaultId: 0,
  cancelId: 2,
  noLink: true,
});

/** The question's answer by button index: anything but the two buttons is a closed box. */
export const gameOfAnswer = (response: number): GameProfile | null => {
  if (response === 0) {
    return 'poe1';
  }
  return response === 1 ? 'poe2' : null;
};

/** The Electron members the choice uses. */
export type ChoiceHost = {
  readonly app: Pick<App, 'getPath' | 'setPath' | 'exit' | 'relaunch' | 'quit' | 'whenReady'>;
  readonly showNotice: (text: string) => void;
};

/** Lines written before the main log exists (the choice runs before ready) are kept and written first at start. */
export const createLineSink = () => {
  const state: { pending: string[]; log: ((line: string) => void) | null } = {
    pending: [],
    log: null,
  };
  return {
    write: (line: string): void => {
      if (state.log === null) {
        state.pending.push(line);
      } else {
        state.log(line);
      }
    },
    attach: (log: (line: string) => void): void => {
      state.log = log;
      for (const line of state.pending.splice(0)) {
        log(line);
      }
    },
  };
};

export type LineSink = ReturnType<typeof createLineSink>;

type GameSwitch = ReturnType<typeof createGameSwitch>;

/** The choice written now; a failed write is logged, the start goes on (R20). */
const recordChoice = (
  at: {
    readonly choicePath: string;
    readonly disk: ChoiceDisk;
    readonly log: (line: string) => void;
  },
  game: GameProfile,
): void => {
  const written = writeChoice(at.choicePath, game, at.disk);
  if (!written.ok) {
    at.log(`game-choice: ${written.error}`);
  }
};

/**
 * The first start's one question, after ready. PoE2 switches through the tray's switch (it writes poe2 and
 * relaunches with --game=poe2); PoE1, a closed box or a failed question write poe1, the profile this start runs.
 */
const askOnce = async (deps: {
  readonly ready: () => Promise<void>;
  readonly ask: () => Promise<GameProfile | null>;
  readonly gameSwitch: GameSwitch;
  readonly quitting: () => boolean;
  readonly choicePath: string;
  readonly disk: ChoiceDisk;
  readonly log: (line: string) => void;
}): Promise<void> => {
  const answer = await deps
    .ready()
    .then(async () => deps.ask())
    .then(
      (game): Result<GameProfile | null, string> => ({ ok: true, value: game }),
      (e: unknown): Result<GameProfile | null, string> => ({ ok: false, error: messageOf(e) }),
    );
  if (!answer.ok) {
    // Review W2: a question that never showed is no answer; the next start asks again.
    deps.log(
      `game-choice: the PoE1 or PoE2 question failed, poe1 for this start, nothing written so the next start asks again: ${answer.error}`,
    );
    return;
  }
  if (answer.value === 'poe2' && deps.quitting()) {
    deps.log('game-choice: asked PoE1 or PoE2: poe2, the overlay is quitting: no switch');
    recordChoice(deps, 'poe2');
    return;
  }
  if (answer.value === 'poe2') {
    deps.log('game-choice: asked PoE1 or PoE2: poe2, switching');
    deps.gameSwitch.switchGame();
    return;
  }
  deps.log(
    answer.value === null
      ? 'game-choice: the PoE1 or PoE2 question was closed: keeping poe1'
      : 'game-choice: asked PoE1 or PoE2: poe1',
  );
  recordChoice(deps, 'poe1');
};

/** The chosen game's window title in the start's list (null: none ran); a title other than the plain name is logged. */
const windowTitleOf = (
  list: ReturnType<OpenWindows>,
  profile: GameProfile,
  log: (line: string) => void,
): string | null => {
  for (const note of windowNotesOf(list)) {
    log(`game-choice: ${note}`);
  }
  const title = gameTitlesOf(list)[profile] ?? null;
  if (title !== null && title !== GAME_WINDOW_NAMES[profile]) {
    log(
      `game-choice: the ${profile} window is titled "${title}": the overlay attaches to that title`,
    );
  }
  return title;
};

/**
 * The profile from the flag, else the one game running, else the last choice; the choice is written, the profile fixed,
 * a PoE1 start moves userData to its own folder, and the tray gets the switch. A bad flag refuses the start: one
 * notice, exit 1. With no choice file and no single game running the start runs poe1 and asks once after ready, the
 * answer written then. Answers the switch, the question's settling (null when none is asked) and the chosen
 * game's full window title (null when it did not run), null for a refused start.
 */
export const takeProfile = ({
  host,
  ports,
  dataDir,
  sink,
  quitting,
}: {
  readonly host: ChoiceHost;
  readonly ports: StartPorts;
  readonly dataDir: string;
  readonly sink: LineSink;
  /** Review W1: the overlay's quit began, so the question's PoE2 answer switches nothing. */
  readonly quitting: () => boolean;
}): {
  readonly gameSwitch: GameSwitch;
  readonly asked: Promise<void> | null;
  readonly windowTitle: string | null;
} | null => {
  const choicePath = choicePathOf(dataDir);
  const list = ports.windows();
  const plan = startPlan({
    flag: flagOf(ports.args),
    running: runningOf(list, sink.write),
    last: lastChoice(choicePath, ports.disk),
  });
  if (!plan.ok) {
    sink.write(`game-choice: start refused: ${plan.error}`);
    host.showNotice(plan.error);
    host.app.exit(1);
    return null;
  }
  const { profile, line, ask } = plan.value;
  sink.write(line);
  const at = { choicePath, disk: ports.disk, log: sink.write };
  if (ask !== true) {
    recordChoice(at, profile);
  }
  const windowTitle = windowTitleOf(list, profile, sink.write);
  fixProfile(profile);
  if (profile === 'poe1') {
    host.app.setPath('userData', join(host.app.getPath('appData'), POE1_USER_DATA_FOLDER));
  }
  const gameSwitch = createGameSwitch({
    profile,
    args: ports.args,
    choicePath,
    disk: ports.disk,
    relaunch: (options) => {
      host.app.relaunch(options);
    },
    quit: () => {
      host.app.quit();
    },
    log: sink.write,
  });
  setTraySwitch(gameSwitch);
  const ready = async (): Promise<void> => host.app.whenReady();
  const asked =
    ask === true ? askOnce({ ...at, ready, ask: ports.askGame, gameSwitch, quitting }) : null;
  return { gameSwitch, asked, windowTitle };
};
