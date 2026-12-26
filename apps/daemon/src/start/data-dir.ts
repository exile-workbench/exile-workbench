// The data folder (S7 R1): created when absent and proven writable before the store opens, and the repo root a --data-dir must stay out of.
import { dirname, join } from 'node:path';
import { describeFsError, type FsAdapter } from '../adapters/fs.ts';
import { startError, type StartStep } from './flags.ts';

const WRITE_CHECK = 'daemon.write-check';
const REPO_MARKER = 'pnpm-workspace.yaml';

/** Creates `dataDir` when absent and writes and removes one probe file. Any failure is `data-dir`. */
export const ensureDataDir = async (dataDir: string, fs: FsAdapter): Promise<StartStep<string>> => {
  try {
    await fs.makeDir(dataDir);
  } catch (error) {
    return startError('data-dir', `cannot create ${dataDir}: ${describeFsError(error)}`);
  }
  const probe = join(dataDir, WRITE_CHECK);
  try {
    await fs.writeBytes(probe, new Uint8Array(0));
    await fs.removeFile(probe);
  } catch (error) {
    return startError('data-dir', `cannot write in ${dataDir}: ${describeFsError(error)}`);
  }
  return { ok: true, value: dataDir };
};

/** The nearest folder at or above `startDir` that holds `pnpm-workspace.yaml`, else null (a copied bundle). */
export const findRepoRoot = async (startDir: string, fs: FsAdapter): Promise<string | null> => {
  let dir = startDir;
  for (;;) {
    if ((await fs.kind(join(dir, REPO_MARKER))) === 'file') {
      return dir;
    }
    const parent = dirname(dir);
    if (parent === dir) {
      return null;
    }
    dir = parent;
  }
};
