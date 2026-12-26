// The paths of both layouts: the repo's (S6 Task 23), where the branded node copy, the daemon bundle and the brand icon sit in the repo that holds APT main's build, and the installed one (S38 R10), marked by ew-install.json. Exports installPaths.
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { INSTALL_MARKER } from '@exile-workbench/contracts/daemon-place';

const WORKSPACE_MARKER = 'pnpm-workspace.yaml';
// APT main's folder `<repo>/.build/vendor/apt/main` sits four levels under the repo root.
const LEGACY_DEPTH = 4;

/** Where the launcher finds node and the daemon, and which repo root they came from. */
export type InstallPaths = {
  readonly root: string;
  /** False when no folder above the app holds a marker, and the root is the four-levels-up guess. */
  readonly found: boolean;
  /** The branded copy of the pinned `tools/node/node.exe` (build/brand-exes.mjs), so Task Manager names the daemon. */
  readonly nodeExe: string;
  readonly bundle: string;
  /** The brand .ico (build/brand-icons.mjs) for the windows our code opens. */
  readonly icon: string;
  /** The pinned node's sha256 and the stamp recording which node the branded copy came from (node-pin.ts). */
  readonly nodePin: string;
  readonly nodeStamp: string;
};

const pathsUnder = (where: { readonly root: string; readonly found: boolean }): InstallPaths => ({
  ...where,
  nodeExe: join(where.root, '.build', 'bin', 'exile-workbench-daemon.exe'),
  bundle: join(where.root, 'apps', 'daemon', 'dist', 'daemon.mjs'),
  icon: join(where.root, '.build', 'brand', 'icon.ico'),
  nodePin: join(where.root, 'tools', 'node', 'node.sha256'),
  nodeStamp: join(where.root, '.build', 'bin', 'exile-workbench-daemon.json'),
});

// S38: the installed layout, as scripts/pack/layout.mjs stages it.
const installedUnder = (root: string): InstallPaths => ({
  root,
  found: true,
  nodeExe: join(root, 'bin', 'exile-workbench-daemon.exe'),
  bundle: join(root, 'daemon', 'daemon.mjs'),
  icon: join(root, 'icon.ico'),
  nodePin: join(root, 'bin', 'node.sha256'),
  nodeStamp: join(root, 'bin', 'exile-workbench-daemon.json'),
});

/**
 * The installed root is the nearest folder at or above `appPath` holding `ew-install.json` (S38 R10). The repo root is the nearest folder at or above `appPath` holding `pnpm-workspace.yaml`, so Electron started with the
 * app folder (`.build/vendor/apt/main`) or its file (`.../main/dist/main.js`, app path `.../dist`) finds the same root.
 */
export const installPaths = (
  appPath: string,
  exists: (path: string) => boolean = existsSync,
): InstallPaths => {
  let dir = resolve(appPath);
  for (;;) {
    if (exists(join(dir, INSTALL_MARKER))) {
      return installedUnder(dir);
    }
    if (exists(join(dir, WORKSPACE_MARKER))) {
      return pathsUnder({ root: dir, found: true });
    }
    const parent = dirname(dir);
    if (parent === dir) {
      return pathsUnder({
        root: resolve(appPath, ...Array<string>(LEGACY_DEPTH).fill('..')),
        found: false,
      });
    }
    dir = parent;
  }
};
