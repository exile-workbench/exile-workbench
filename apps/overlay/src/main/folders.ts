// The folders the overlay keeps data in: the pack's rule against them and the installed entry read the same names as the mount. Exports DATA_FOLDER, USER_DATA_FOLDER, dataDirOf.
import { dirname, join } from 'node:path';
import type { App } from 'electron';

/** `%LOCALAPPDATA%\ExileWorkbench`, the daemon's data folder. */
export const DATA_FOLDER = 'ExileWorkbench';

/** The shared folder APT's single-instance lock is taken in, and the PoE2 profile's own. */
export const USER_DATA_FOLDER = 'ExileWorkbench-overlay';

/** The data folder. Electron names only the roaming folder, whose sibling is Local. */
export const dataDirOf = (app: Pick<App, 'getPath'>): string =>
  join(dirname(app.getPath('appData')), 'Local', DATA_FOLDER);
