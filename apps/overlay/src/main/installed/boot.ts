// The packed program's entry (S38 R11, R12): it runs before any other module of the main process. Velopack's four arguments end here with exit 0, taking no lock and opening nothing; every other start leaves the install folder, names itself to Windows and loads the main module. Exports boot, velopackArgument; build-overlay.mjs bundles it as dist/boot.js.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseJson } from '@exile-workbench/contracts';
import { INSTALL_MARKER } from '@exile-workbench/contracts/daemon-place';
import electron from 'electron';
import { z } from 'zod';
import { installPaths } from '../install-paths.ts';
import { readText } from '../read-text.ts';

/** Velopack 1.2.0's arguments (src/lib-rust/src/constants.rs), each followed by a version. */
const VELOPACK_ARGUMENTS = [
  '--veloapp-install',
  '--veloapp-updated',
  '--veloapp-obsolete',
  '--veloapp-uninstall',
] as const;

type VelopackArgument = (typeof VELOPACK_ARGUMENTS)[number];

/** The Velopack argument this start carries, null for a user's start. */
export const velopackArgument = (args: readonly string[]): VelopackArgument | null =>
  VELOPACK_ARGUMENTS.find((name) => args.includes(name)) ?? null;

/** What boot asks of the process and Electron; a test passes fakes. */
export type BootHost = {
  readonly args: readonly string[];
  /** Leaves the install folder: a browser the Hub opens inherits the working directory, which locks the folder an update renames. */
  readonly leaveInstallFolder: () => void;
  /** The shortcuts' user model id, so Windows shows this program's notifications; nothing outside an installed copy. */
  readonly nameToWindows: () => void;
  readonly exit: (code: number) => void;
};

/** R11. `load` runs the main module, at once: Electron's calls before `ready` sit in its top level. */
export const boot = (load: () => void, host: BootHost = systemHost()): void => {
  if (velopackArgument(host.args) !== null) {
    host.exit(0);
    return;
  }
  host.leaveInstallFolder();
  host.nameToWindows();
  load();
};

const Marker = z.looseObject({ packId: z.string() });

/** Velopack names the shortcuts' id `velopack.<pack id>` (S38 R11); the pack passes the same one to vpk. */
const userModelId = (appPath: string): string | null => {
  const text = readText(join(installPaths(appPath).root, INSTALL_MARKER));
  const marker = text.ok ? parseJson(text.value, Marker, 'the install marker') : text;
  return marker.ok ? `velopack.${marker.value.packId}` : null;
};

function systemHost(): BootHost {
  const { app } = electron;
  return {
    args: process.argv.slice(1),
    leaveInstallFolder: () => {
      process.chdir(homedir());
    },
    nameToWindows: () => {
      const id = userModelId(app.getAppPath());
      if (id !== null) {
        app.setAppUserModelId(id);
      }
    },
    exit: (code) => {
      app.exit(code);
    },
  };
}
