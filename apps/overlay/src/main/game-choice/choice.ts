// The game choice (S24 R20, R21): the last choice in `<dataDir>\overlay-game.json`, written atomically, and the start
// plan that picks the profile before ready. Exports readChoice, writeChoice, choicePathOf, flagOf, startPlan, nodeDisk.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseJsonText, type Result } from '@exile-workbench/contracts';
import { z } from 'zod';
import { messageOf } from '../error-text.ts';
import type { GameProfile } from '../host-config.ts';
import type { Running } from './detect.ts';

/** The disk the choice file lives on (port): a test passes an in-memory one. */
export type ChoiceDisk = {
  /** Whether the file is there at all: only a missing choice file asks the first start's question. */
  readonly exists: (path: string) => boolean;
  readonly readText: (path: string) => Result<string, string>;
  readonly writeText: (path: string, text: string) => void;
  readonly rename: (from: string, to: string) => void;
};

const CHOICE_FILE = 'overlay-game.json';
/** The flag that names the game: the start reads it, a switch relaunches with it. */
export const FLAG = '--game';
const GAMES = ['poe1', 'poe2'] as const satisfies readonly GameProfile[];
const ChoiceSchema = z.object({ v: z.literal(1), game: z.enum(['poe1', 'poe2']) });

const refused = <T>(error: string): Result<T, string> => ({ ok: false, error });

/** Adapter: the real file system; the data folder may not exist yet on a first start. */
export const nodeDisk = (): ChoiceDisk => ({
  exists: existsSync,
  readText: (path) => {
    try {
      return { ok: true, value: readFileSync(path, 'utf8') };
    } catch (e) {
      return refused(messageOf(e));
    }
  },
  writeText: (path, text) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text, 'utf8');
  },
  rename: renameSync,
});

/** `<dataDir>\overlay-game.json`, beside the daemon's files (X11). */
export const choicePathOf = (dataDir: string): string => join(dataDir, CHOICE_FILE);

/** The last choice: missing, unreadable, not JSON or an unknown value reads as poe1 (R20). */
export const readChoice = (path: string, disk: ChoiceDisk = nodeDisk()): GameProfile => {
  const text = disk.readText(path);
  const json = text.ok ? parseJsonText(text.value) : text;
  const parsed = json.ok ? ChoiceSchema.safeParse(json.value) : null;
  return parsed?.success === true ? parsed.data.game : 'poe1';
};

/** The last choice, null when no choice file exists (a first start); a file there reads as readChoice reads it. */
export const lastChoice = (path: string, disk: ChoiceDisk = nodeDisk()): GameProfile | null =>
  disk.exists(path) ? readChoice(path, disk) : null;

/** A temp file renamed over the old one: a reader sees the old file or the new one, never half of one. */
export const writeChoice = (
  path: string,
  game: GameProfile,
  disk: ChoiceDisk = nodeDisk(),
): Result<void, string> => {
  const temp = `${path}.tmp`;
  try {
    disk.writeText(temp, `${JSON.stringify({ v: 1, game })}\n`);
    disk.rename(temp, path);
    return { ok: true, value: undefined };
  } catch (e) {
    return refused(`the game choice was not written: ${messageOf(e)}`);
  }
};

/** A `--game` or `--game=<value>` argument. */
export const isGameFlag = (arg: string): boolean => arg === FLAG || arg.startsWith(`${FLAG}=`);

/** The `--game=` value of the arguments (the last one), '' for a bare `--game`, null when absent. */
export const flagOf = (argv: readonly string[]): string | null => {
  const flag = argv.findLast(isGameFlag);
  if (flag === undefined) {
    return null;
  }
  return flag === FLAG ? '' : flag.slice(FLAG.length + 1);
};

const isGame = (value: string | null): value is GameProfile => GAMES.some((game) => game === value);

/**
 * R21's order: the flag, else the one game running, else the last choice; an unknown flag refuses the start. With no
 * choice file (`last` null) the start runs poe1 and asks PoE1 or PoE2 once.
 */
export const startPlan = (input: {
  readonly flag: string | null;
  readonly running: Running;
  readonly last: GameProfile | null;
}): Result<
  { readonly profile: GameProfile; readonly line: string; readonly ask?: true },
  string
> => {
  const { flag, running, last } = input;
  if (flag !== null && !isGame(flag)) {
    const known = GAMES.map((g) => `${FLAG}=${g}`).join(', ');
    return refused(`${FLAG}=${flag} is not a game this overlay knows: ${known}`);
  }
  const runningOne = running === 'poe1' || running === 'poe2' ? running : null;
  const profile = flag ?? runningOne ?? last ?? 'poe1';
  const line = `game-choice: flag=${flag ?? 'none'} running=${running} last=${last ?? 'none'} -> ${profile}`;
  return {
    ok: true,
    value:
      flag === null && runningOne === null && last === null
        ? { profile, ask: true, line: `${line}, asking PoE1 or PoE2 once` }
        : { profile, line },
  };
};
