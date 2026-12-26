// The tray's name (patch apt/0001): APT's AppTray titles its tooltip and menu with this, never APT's name or Electron's version.
import { overlayVersion } from './overlay-build.ts';

/** The tray tooltip and its menu's title. */
export const trayTitle = (): string => `Exile Workbench v${overlayVersion()}`;
