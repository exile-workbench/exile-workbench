// The game-data start step (S6 R14, Q2, S23 R7): each game's GameData over the data folder, built eagerly once; a failed init is a value, the start goes on.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Game, Result } from '@exile-workbench/contracts';
import { createGameData, createPoe1GameData, type GameData } from '@exile-workbench/game-data';
import { readDataFile } from '../adapters/fs.ts';

/**
 * Where game-data's files are: `dir` holds `data/poe2` and `data/poe1`, `bundleUrl` is EE2's core with its `data/` beside
 * it, `aptBundleUrl` APT's core with its own `data/` beside it (S23 R4). No `aptBundleUrl` = no PoE1 game data.
 */
export type GameDataFiles = {
  readonly dir: string;
  readonly bundleUrl: URL;
  readonly aptBundleUrl?: URL;
};

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const initFailed = (error: unknown): Result<GameData, string> => ({
  ok: false,
  error: `game data: ${messageOf(error)}`,
});

const CONSOLE_METHODS = ['error', 'warn', 'log', 'info'] as const;

// EE2's init writes to the console (its stubbed trade data): while it runs those lines go to the daemon log,
// so stderr keeps only the daemon's own lines (S7 R9). The start awaits the init before anything else runs.
const consoleTo = async <T>(log: (line: string) => void, run: () => Promise<T>): Promise<T> => {
  const target = console;
  const saved = CONSOLE_METHODS.map((method) => [method, target[method].bind(target)] as const);
  for (const method of CONSOLE_METHODS) {
    target[method] = (...parts: unknown[]): void => {
      log(parts.map(String).join(' '));
    };
  }
  try {
    return await run();
  } finally {
    for (const [method, original] of saved) {
      target[method] = original;
    }
  }
};

type GameDataLogger = {
  readonly debug: (fields: object, line: string) => void;
  readonly info: (fields: object, line: string) => void;
  readonly error: (fields: object, line: string) => void;
};

type Readers = Pick<Parameters<typeof createGameData>[0], 'read' | 'readBytes'>;

/** The fs adapter's reads: text under `dir`, bytes beside the bundle. */
const readersOf = (dir: string, bundleUrl: URL): Readers => {
  const decoder = new TextDecoder();
  return {
    read: (relPath) => {
      const bytes = readDataFile(join(dir, relPath));
      return bytes.ok ? decoder.decode(bytes.value) : null;
    },
    readBytes: (relPath) => {
      const bytes = readDataFile(join(dirname(fileURLToPath(bundleUrl)), relPath));
      return bytes.ok ? bytes.value : null;
    },
  };
};

/** The one GameData of the process over the fs adapter: text reads under `dir`, bytes beside the bundle. */
export const openGameData = async (
  files: GameDataFiles,
  log: (line: string) => void,
): Promise<Result<GameData, string>> => {
  try {
    const gameData = await consoleTo(log, async () =>
      createGameData({
        ...readersOf(files.dir, files.bundleUrl),
        bundleUrl: files.bundleUrl,
        log,
      }),
    );
    return { ok: true, value: gameData };
  } catch (error) {
    return initFailed(error);
  }
};

// game-data's build puts a stub in place of EE2's trade data (build/stubs/trade-data.ts), and EE2 reports it as a failure at each start.
const STUBBED = 'stubbed: no trade data offline';

/** EE2's own lines in the daemon log: the expected one at debug, so nobody takes it for a fault. */
export const gameDataLog =
  (logger: Pick<GameDataLogger, 'debug' | 'info'>) =>
  (line: string): void => {
    if (line.endsWith(STUBBED)) {
      logger.debug({ part: 'game-data' }, line);
    } else {
      logger.info({ part: 'game-data' }, line);
    }
  };

/** Q2: built eagerly, once, before any module registers; a failed init leaves `price` failed and the start goes on. */
const loadGameData = async (
  files: GameDataFiles,
  logger: GameDataLogger,
): Promise<Result<GameData, string>> => {
  const gameData = await openGameData(files, gameDataLog(logger));
  if (!gameData.ok) {
    logger.error({ part: 'game-data', error: gameData.error }, 'game data did not load');
  }
  return gameData;
};

/** An init error and its cause, one line (the APT loader wraps the bundle's own error). */
const causeOf = (error: unknown): string =>
  error instanceof Error && error.cause !== undefined
    ? `${error.message}: ${messageOf(error.cause)}`
    : messageOf(error);

/**
 * S23 R7: the PoE1 GameData over APT's core, built once at start; a bundle that fails to load or init is a value and one
 * `game-data.poe1-init-failed` line, and PoE2 is untouched.
 */
export const loadPoe1GameData = async (
  files: GameDataFiles,
  logger: GameDataLogger,
): Promise<Result<GameData, string>> => {
  const { aptBundleUrl } = files;
  const log = (line: string): void => {
    logger.info({ part: 'game-data', game: 'poe1' }, line);
  };
  let gameData: Result<GameData, string>;
  if (aptBundleUrl === undefined) {
    gameData = { ok: false, error: 'no APT bundle is configured' };
  } else {
    try {
      const value = await consoleTo(log, async () =>
        createPoe1GameData({ ...readersOf(files.dir, aptBundleUrl), bundleUrl: aptBundleUrl, log }),
      );
      gameData = { ok: true, value };
    } catch (error) {
      gameData = { ok: false, error: causeOf(error) };
    }
  }
  if (!gameData.ok) {
    logger.error({ part: 'game-data', error: gameData.error }, 'game-data.poe1-init-failed');
  }
  return gameData;
};

/** S23 R7: `ctx.gameDataOf`: each game's GameData or its init error. */
export const gameDataOfFrom =
  (games: { readonly [G in Game]: Result<GameData, string> }) =>
  (game: Game): Result<GameData, string> =>
    games[game];

/** S6 R14, S23 R7: each game's GameData, built once at start; a PoE1 init error leaves PoE2 as it was. */
export const loadGamesData = async (files: GameDataFiles, logger: GameDataLogger) => {
  const gameData = await loadGameData(files, logger);
  const poe1 = await loadPoe1GameData(files, logger);
  return { gameData, gameDataOf: gameDataOfFrom({ poe1, poe2: gameData }) };
};
