// Whether a vitest run reads the built daemon: its globalSetup (packages/config/testing/build-daemon.ts) builds it for no other. Exports builtDaemonFiles, runReadsDaemon.
import { join } from 'node:path';
import { readLayer } from '../../packages/config/testing/budget-reporter.ts';
import { namedFiles } from '../../packages/config/testing/named-files.ts';
import { REAL_DISK } from '../cargo-legs.mjs';
import { repoFile } from '../unit-files.mjs';

/** Every test file that reads the built daemon. @param {string} root */
export const builtDaemonFiles = async (root) => {
  const [{ git }, { builtDaemonTests }, { loadRepo }] = await Promise.all([
    import('../gate.mjs'),
    import('./readers.mjs'),
    import('./repo.mjs'),
  ]);
  return builtDaemonTests(await loadRepo(root, git));
};

/**
 * A run that names no files does. A unit file starts no process, so for unit files alone the repo is not read.
 * @param {string} root @param {readonly string[]} argv vitest's own words @param {(root: string) => Promise<readonly string[]>} [readersOf]
 */
export const runReadsDaemon = async (root, argv, readersOf = builtDaemonFiles) => {
  const files = namedFiles(argv, repoFile(root));
  if (files === undefined) {
    return true;
  }
  const may = files.filter((f) => readLayer(REAL_DISK.read(join(root, f)) ?? '') !== 'unit');
  const readers = may.length === 0 ? [] : await readersOf(root);
  return may.some((f) => readers.includes(f));
};
