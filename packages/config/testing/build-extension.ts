// The vitest globalSetup of the browser-ext-e2e project (S32 R5, R19): builds the extension once per run with wxt build, so the e2e files only read apps/browser-ext/.output/chrome-mv3 and no two of them write it at once. Exports setup.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runNode } from './build-daemon.ts';

/** Runs the package's pinned WXT CLI (`wxt build`) in apps/browser-ext, failing the run with WXT's output on a non-zero exit. */
export const setup = async (): Promise<void> => {
  const app = fileURLToPath(new URL('../../../apps/browser-ext/', import.meta.url));
  await runNode({
    name: 'the extension build (wxt build)',
    script: join(app, 'node_modules', 'wxt', 'bin', 'wxt.mjs'),
    args: ['build'],
    cwd: app,
  });
};
