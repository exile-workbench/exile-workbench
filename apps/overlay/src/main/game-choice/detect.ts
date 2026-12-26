// Which game runs (S24 R19): the open windows judged by image name and title, `Path of Exile` for PoE1 and
// `Path of Exile 2` for PoE2, a suffix allowed on a known client image (PoE2 1.0 may rename its window). Exports
// runningOf, gameTitlesOf, windowNotesOf and the OpenWindows port (its adapter: adapters/open-windows.ts).
import type { Result } from '@exile-workbench/contracts';
import { GAME_WINDOW_NAMES, type GameProfile } from '../host-config.ts';

/** What the start plan reads: one game, both, none, or a process list that could not be read. */
export type Running = 'poe1' | 'poe2' | 'both' | 'neither' | 'unknown';

/** An open window: its program's file name ('' when Windows does not tell it) and its title. */
export type OpenWindow = { readonly image: string; readonly title: string };

type WindowList = Result<readonly OpenWindow[], string>;

/** The open windows whose title starts with the game's name, or why they could not be read. */
export type OpenWindows = () => WindowList;

/**
 * The client images, lower-cased. Source: Sidekick `src/Sidekick.Common.Platform/Windows/Processes/WindowsProcessProvider.cs:29-34`
 * (commit 638a492f, serves PoE1 and PoE2 alike). One image serves both games, so the title decides which one runs.
 */
const GAME_IMAGES: readonly string[] = [
  'pathofexile.exe',
  'pathofexile_x64.exe',
  'pathofexile_kg.exe',
  'pathofexile_x64_kg.exe',
  'pathofexilesteam.exe',
  'pathofexile_x64steam.exe',
] as const;

const isClient = ({ image }: OpenWindow): boolean => GAME_IMAGES.includes(image.toLowerCase());

/** Images whose window may carry the game's name but never is the game: Explorer, browsers, chat, launchers. */
const NOT_GAME_IMAGES: readonly string[] = [
  'explorer.exe',
  'chrome.exe',
  'msedge.exe',
  'firefox.exe',
  'brave.exe',
  'opera.exe',
  'vivaldi.exe',
  'discord.exe',
  'steam.exe',
  'steamwebhelper.exe',
  'epicgameslauncher.exe',
] as const;

// PoE2 is tried first: `Path of Exile 2` also starts with `Path of Exile `.
const NAMES = [
  ['poe2', GAME_WINDOW_NAMES.poe2],
  ['poe1', GAME_WINDOW_NAMES.poe1],
] as const;
const ALPHANUMERIC = /[\p{L}\p{N}]/u;
// A digit after `Path of Exile ` names a numbered game (`Path of Exile 20`), never PoE1 with a suffix.
const NUMBERED = /^ \p{N}/u;

/** The title is the name alone, or the name followed by a non-alphanumeric character (a suffix such as ` (1.0.0)`). */
const namesWithSuffix = (title: string, name: string): boolean => {
  if (!title.startsWith(name)) {
    return false;
  }
  const rest = title.slice(name.length);
  return rest === '' || (!ALPHANUMERIC.test(rest.charAt(0)) && !NUMBERED.test(rest));
};

/**
 * The game one window is: a listed client image with the name or the name and a suffix; an unlisted image only with the
 * exact plain name (main's rule before 1.0, so an unknown launcher variant keeps the overlay); a non-game image never.
 */
const gameOfWindow = (image: string, title: string): GameProfile | undefined => {
  const key = image.toLowerCase();
  if (NOT_GAME_IMAGES.includes(key)) {
    return undefined;
  }
  const known = GAME_IMAGES.includes(key);
  return NAMES.find(([, name]) => (known ? namesWithSuffix(title, name) : title === name))?.[0];
};

/**
 * The window title of each game running, the first window of each, as the client shows it; none for an unread list.
 */
export const gameTitlesOf = (list: WindowList): Partial<Readonly<Record<GameProfile, string>>> => {
  const titles: Partial<Record<GameProfile, string>> = {};
  const windows = list.ok ? list.value : [];
  // The windows come top one first, an order that changes as he plays: the client itself is asked before any other program.
  for (const { image, title } of [...windows.filter(isClient), ...windows]) {
    const game = gameOfWindow(image, title);
    if (game !== undefined && titles[game] === undefined) {
      titles[game] = title;
    }
  }
  return titles;
};

/** Why a window named like a game is not attached to: an unlisted image with a suffixed title. */
const noteOf = ({ image, title }: OpenWindow): string | null => {
  const key = image.toLowerCase();
  const named = NAMES.find(([, name]) => namesWithSuffix(title, name));
  if (named === undefined || NOT_GAME_IMAGES.includes(key) || title === named[1]) {
    return null;
  }
  return GAME_IMAGES.includes(key)
    ? null
    : `${image} titled "${title}" is not a known client image: not attached, set windowTitle`;
};

/** The lines to log once each about the list's game-like windows the overlay does not attach to (D1 review W2). */
export const windowNotesOf = (list: WindowList): readonly string[] =>
  (list.ok ? list.value : []).map(noteOf).filter((line) => line !== null);

/** The games whose window is open; a failed read answers unknown and logs why. */
export const runningOf = (list: WindowList, log: (line: string) => void): Running => {
  if (!list.ok) {
    log(`game-choice: the open windows could not be read, running=unknown: ${list.error}`);
    return 'unknown';
  }
  const titles = gameTitlesOf(list);
  if (titles.poe1 !== undefined && titles.poe2 !== undefined) {
    return 'both';
  }
  if (titles.poe1 !== undefined) {
    return 'poe1';
  }
  return titles.poe2 === undefined ? 'neither' : 'poe2';
};
