// Where a game's client log stands when no setting names it (S48 D-S48-22): the folder Windows holds for the game's Steam install.
import { win32 } from 'node:path';
import type { Game } from '@exile-workbench/contracts';
import type { FsAdapter } from '../../adapters/fs.ts';

const STEAM_APPS = { poe1: '238960', poe2: '2694490' } as const satisfies Record<Game, string>;
const UNINSTALL = 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall';

/** The path the registry names, null when the game is not installed. The file itself can be absent. */
export const installedClientLog = async (
  game: Game,
  files: Pick<FsAdapter, 'registryText'>,
  signal: AbortSignal,
): Promise<string | null> => {
  const key = `${UNINSTALL}\\Steam App ${STEAM_APPS[game]}`;
  const folder = await files.registryText(key, 'InstallLocation', signal);
  return folder === null ? null : win32.join(folder, 'logs', 'Client.txt');
};
