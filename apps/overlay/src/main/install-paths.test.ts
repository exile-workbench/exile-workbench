// @layer unit. S6 Task 23: the repo root is the folder holding pnpm-workspace.yaml, whether Electron got APT main's folder or its dist file's folder.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { installPaths } from './install-paths.ts';

const REPO = 'C:\\repo';
const MAIN = join(REPO, '.build', 'vendor', 'apt', 'main');
const inRepo = (path: string): boolean => path === join(REPO, 'pnpm-workspace.yaml');

describe('installPaths', () => {
  it('the app folder and its dist folder both resolve the repo holding pnpm-workspace.yaml', () => {
    for (const appPath of [MAIN, join(MAIN, 'dist')]) {
      expect(installPaths(appPath, inRepo), appPath).toEqual({
        root: REPO,
        found: true,
        // The branded copy of tools/node/node.exe that build-overlay writes (brand-exes.mjs).
        nodeExe: join(REPO, '.build', 'bin', 'exile-workbench-daemon.exe'),
        bundle: join(REPO, 'apps', 'daemon', 'dist', 'daemon.mjs'),
        icon: join(REPO, '.build', 'brand', 'icon.ico'),
        nodePin: join(REPO, 'tools', 'node', 'node.sha256'),
        nodeStamp: join(REPO, '.build', 'bin', 'exile-workbench-daemon.json'),
      });
    }
  });

  it('S38 AC7: under an ew-install.json the paths are the installed layout, also from its dist folder, and the nearest marker wins', () => {
    const root = join(REPO, 'current');
    const app = join(root, 'resources', 'app');
    const installed = (path: string): boolean =>
      path === join(root, 'ew-install.json') || path === join(REPO, 'pnpm-workspace.yaml');
    for (const appPath of [app, join(app, 'dist')]) {
      expect(installPaths(appPath, installed), appPath).toEqual({
        root,
        found: true,
        nodeExe: join(root, 'bin', 'exile-workbench-daemon.exe'),
        bundle: join(root, 'daemon', 'daemon.mjs'),
        icon: join(root, 'icon.ico'),
        nodePin: join(root, 'bin', 'node.sha256'),
        nodeStamp: join(root, 'bin', 'exile-workbench-daemon.json'),
      });
    }
  });

  it('with no workspace file above the app the root is four levels up and marked a guess', () => {
    const paths = installPaths(MAIN, () => false);
    expect(paths.root).toBe(REPO);
    expect(paths.found).toBe(false);
  });
});
