// The folders the overlay keeps data in (X11, S6 R12): the pack's rule against them (S38 R3) and the installed entry (S38 R12) read the same names as the mount. Exports DATA_FOLDER, USER_DATA_FOLDER, dataDirOf.
import { dirname, join } from 'node:path';
import type { App } from 'electron';

/** X11: `%LOCALAPPDATA%\ExileWorkbench`, the daemon's data folder. */
export const DATA_FOLDER = 'ExileWorkbench';

/** The shared folder APT's single-instance lock is taken in, and the PoE2 profile's own (S24 R3, D-S24-5). */
export const USER_DATA_FOLDER = 'ExileWorkbench-overlay';

/** X11's folder. Electron names only the roaming folder, whose sibling is Local. */
export const dataDirOf = (app: Pick<App, 'getPath'>): string =>
  join(dirname(app.getPath('appData')), 'Local', DATA_FOLDER);
