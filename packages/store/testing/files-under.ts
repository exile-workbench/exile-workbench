// Test helper (S22 fix round W6): the archive files a store test wrote, read back from its temp data dir.
// eslint-disable-next-line no-restricted-imports -- a test reads its own temp data dir back
import { existsSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** Every file under `dir` as `<stream>/<file>` with forward slashes, or none when the folder does not exist. */
export const filesUnder = (dir: string): readonly string[] =>
  existsSync(dir)
    ? readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'))
    : [];
