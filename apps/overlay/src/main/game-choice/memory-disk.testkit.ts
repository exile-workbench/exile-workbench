// Test kit of the game-choice tests: the choice file's disk (choice.ts ChoiceDisk) in memory, a map of named files.
// Test code only: nothing in the overlay imports it.
import type { Result } from '@exile-workbench/contracts';
import type { ChoiceDisk } from './choice.ts';

/** `onWrite` sees each written path in order; `failRename` plants an interruption right after the temp file is written. */
export const memoryDisk = (
  files: Map<string, string>,
  plant: { readonly onWrite?: (path: string) => void; readonly failRename?: true } = {},
): ChoiceDisk => ({
  exists: (path) => files.has(path),
  readText: (path): Result<string, string> => {
    const text = files.get(path);
    return text === undefined ? { ok: false, error: `ENOENT: ${path}` } : { ok: true, value: text };
  },
  writeText: (path, text) => {
    plant.onWrite?.(path);
    files.set(path, text);
  },
  rename: (from, to) => {
    if (plant.failRename === true) {
      throw new Error('EPERM: planted interruption');
    }
    const text = files.get(from);
    if (text === undefined) {
      throw new Error(`ENOENT: ${from}`);
    }
    files.set(to, text);
    files.delete(from);
  },
});
