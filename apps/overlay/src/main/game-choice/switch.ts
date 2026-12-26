// The game switch (S24 R10, R22): the tray's Switch to PoE1/PoE2 writes the other game, relaunches this overlay with
// --game=<other> and quits through APT's quit hook with the daemon left running; the same path restarts the same game for
// a renamed window (S24 R19b). Exports createGameSwitch, relaunchArgs, retitleArgs, otherOf.
import type { GameProfile } from '../host-config.ts';
import { FLAG, isGameFlag, writeChoice, type ChoiceDisk } from './choice.ts';
import { keptArgs, recordArg, retitleRecords, type RetitleRecord } from './retitle.ts';

const NAMES = { poe1: 'PoE1', poe2: 'PoE2' } as const satisfies Readonly<
  Record<GameProfile, string>
>;

/** The game a switch goes to. */
export const otherOf = (game: GameProfile): GameProfile => (game === 'poe1' ? 'poe2' : 'poe1');

/** This process's arguments with any --game= replaced by --game=<game>, last. */
export const relaunchArgs = (args: readonly string[], game: GameProfile): string[] => [
  ...args.filter((a) => !isGameFlag(a)),
  `${FLAG}=${game}`,
];

/** A same-game restart's arguments (S24 R19b): relaunchArgs over the fresh restart records, this restart's record last. */
export const retitleArgs = (
  args: readonly string[],
  game: GameProfile,
  record: RetitleRecord,
): string[] => [
  ...relaunchArgs(keptArgs(args, record.atMs), game),
  recordArg(record.title, record.atMs),
];

export type GameSwitchDeps = {
  readonly profile: GameProfile;
  /** `process.argv.slice(1)`: what Electron's relaunch passes by default. */
  readonly args: readonly string[];
  readonly choicePath: string;
  readonly disk: ChoiceDisk;
  /** Electron's `app.relaunch`: the new instance starts once this one exits, so the single-instance lock never refuses it. */
  readonly relaunch: (options: { readonly args: string[] }) => void;
  /** APT's quit hook (`app.quit()`, apt/0001's will-quit runs the mount's quit). */
  readonly quit: () => void;
  readonly log: (line: string) => void;
};

/** The two tray members and the mount's quit gate: a switch leaves even a daemon this overlay started running. */
export const createGameSwitch = (deps: GameSwitchDeps) => {
  const state = { switching: false };
  return {
    switchLabel: (): string => `Switch to ${NAMES[otherOf(deps.profile)]}`,
    switchGame: (): void => {
      // The tray click and the auto-switch may both ask; the first one relaunches.
      if (state.switching) {
        return;
      }
      const other = otherOf(deps.profile);
      const written = writeChoice(deps.choicePath, other, deps.disk);
      if (!written.ok) {
        deps.log(`game-choice: ${written.error}; the relaunch still passes --game=${other}`);
      }
      deps.log(`game-choice: switch ${deps.profile} -> ${other}, relaunch`);
      state.switching = true;
      deps.relaunch({ args: relaunchArgs(deps.args, other) });
      deps.quit();
    },
    /**
     * S24 R19b: the same path for the same game when its window shows a title the host does not wait for: relaunch
     * with --game=<this game> and the restart's record, quit with the daemon left running; the choice file is unchanged.
     */
    restartFor: (title: string, nowMs: number): void => {
      if (state.switching) {
        return;
      }
      deps.log(`game-choice: restart ${deps.profile} for the window title "${title}", relaunch`);
      state.switching = true;
      deps.relaunch({ args: retitleArgs(deps.args, deps.profile, { atMs: nowMs, title }) });
      deps.quit();
    },
    /** The restarts this process's arguments record within the window (S24 R19b). */
    retitleRecords: (nowMs: number): readonly RetitleRecord[] => retitleRecords(deps.args, nowMs),
    /** The mount's quit runs the launcher's quit (the daemon stops with the overlay, S6 R25) only when no switch runs. */
    daemonQuit: async (launcherQuit: () => Promise<void>): Promise<void> =>
      state.switching ? Promise.resolve() : launcherQuit(),
  };
};
