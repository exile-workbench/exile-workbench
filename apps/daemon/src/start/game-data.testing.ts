// The real game data of the daemon's module tests: the package folder it reads and the PoE2 GameData over EE2's built core.
import { fileURLToPath } from 'node:url';
import type { Result } from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import { openGameData } from './game-data.ts';

/** The game-data package folder, which GameData reads its tables from. */
export const gameDataDir = (): string =>
  fileURLToPath(new URL('../../../../packages/game-data/', import.meta.url));

/** The real PoE2 GameData over EE2's built core (expensive: once per file, read-only). */
export const openPoe2GameData = async (): Promise<Result<GameData, string>> => {
  const bundleUrl = await ensureEe2CoreBundle();
  return openGameData({ dir: gameDataDir(), bundleUrl }, () => undefined);
};
