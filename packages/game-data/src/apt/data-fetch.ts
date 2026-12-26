// The APT bundle's data door (S23 R4): the reader its module-local fetch answers through, files under the bundle's
// own `data/` folder only (APT's `public/data/` copied there by the bundle step), never a path out of it.
import { join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Reads one file by absolute path, null when it is missing (the daemon's fs adapter). */
type ReadFile = (path: string) => Uint8Array | null;

/** `relPath` as the bundle's fetch names it (`data/en/items.ndjson`), read beside the bundle; any other path is null. */
export const aptDataReader =
  (bundleUrl: URL, readFile: ReadFile) =>
  (relPath: string): Uint8Array | null => {
    const rel = normalize(relPath);
    if (!rel.startsWith(`data${sep}`) || rel.split(sep).includes('..')) {
      return null;
    }
    return readFile(join(fileURLToPath(new URL('./', bundleUrl)), rel));
  };
