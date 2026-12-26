// The ship build of a checkout, one for the installer (S38 R1) and for the user's own copy (S38 R20). Exports runStep, buildShip.
import { spawnSync } from 'node:child_process';
import console from 'node:console';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

const BUILD_WITHIN_MS = 1_800_000;

/** Runs one step to its end with its output on the console. @param {string} what @param {string} exe @param {{ readonly args: readonly string[], readonly cwd: string }} step */
export const runStep = (what, exe, { args, cwd }) => {
  console.log(`pack: ${what}`);
  const out = spawnSync(exe, args, {
    cwd,
    stdio: 'inherit',
    windowsHide: true,
    timeout: BUILD_WITHIN_MS,
  });
  if (out.status !== 0) {
    throw new Error(`${what} failed: ${out.error?.message ?? 'exit ' + String(out.status)}`);
  }
};

/** The two ship builds of the checkout, and the pinned node first when it or its licence is absent. @param {string} root */
export const buildShip = (root) => {
  const node = join(root, 'tools', 'node');
  if (!existsSync(join(node, 'node.exe')) || !existsSync(join(node, 'LICENSE'))) {
    runStep('fetch the pinned node', process.execPath, {
      args: [join(root, 'scripts', 'fetch-node.mjs')],
      cwd: root,
    });
  }
  const daemon = join(root, 'apps', 'daemon');
  // S9 R46: EW_SHIP_BUILD=1 for the steps: only a ship build may run cargo, and it fails without a fresh backup exe.
  process.loadEnvFile(join(root, 'scripts', 'pack', 'ship-build.env'));
  runStep('build the daemon', process.execPath, {
    args: [join(daemon, 'node_modules', 'tsdown', 'dist', 'run.mjs')],
    cwd: daemon,
  });
  runStep('build the overlay', process.execPath, {
    args: [join(root, 'apps', 'overlay', 'build', 'build-overlay.mjs')],
    cwd: root,
  });
};
