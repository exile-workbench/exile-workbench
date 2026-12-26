// The simulator's OS processes: the PID-tree kill and the dummy old
// overlay (a windowless, idle copy of node.exe). On the host the dummy carries a name no overlay check matches.
import { spawnSync, type ChildProcess } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Spawn } from './fake-game-client.ts';

const TASKKILL = 'C:\\Windows\\System32\\taskkill.exe';

/** The old overlay's image name, as old-overlay.ts matches it: the sandbox dummy only. */
export const OLD_OVERLAY_IMAGE = 'APT Plus.exe';
/** The host dummy's image name: no old-overlay check, ours or the real overlay's, matches it. */
export const HOST_DUMMY_IMAGE = 'ew-sim-idle-dummy.exe';

/** Ends a child and its children (Electron's renderer and GPU processes go with their main) unless it already exited. */
export const killTree = (child: ChildProcess | undefined): void => {
  if (child?.pid === undefined || child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  spawnSync(TASKKILL, ['/F', '/T', '/PID', String(child.pid)], {
    windowsHide: true,
    stdio: 'ignore',
  });
};

export type Dummy = { readonly child: ChildProcess; readonly remove: () => void };

export const startDummy = (spawn: Spawn, image: string): Dummy => {
  const dir = mkdtempSync(join(tmpdir(), 'ew-sim-dummy-'));
  const exe = join(dir, image);
  copyFileSync(process.execPath, exe);
  const child = spawn(exe, ['-e', 'setInterval(() => {}, 2 ** 30)'], { stdio: 'ignore' });
  return {
    child,
    remove: () => {
      rmSync(dir, { recursive: true, force: true });
    },
  };
};
