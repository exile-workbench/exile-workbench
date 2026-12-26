// writePlace (S38 R17): once the daemon holds daemon.lock it writes which process it is and which folder it runs from to `<dataDir>\daemon-place.json`, so an overlay that finds it running knows whether it is its own copy's and when its process is gone.
import { join } from 'node:path';
import { DAEMON_PLACE_FILE, type DaemonPlace } from '@exile-workbench/contracts/daemon-place';
import { describeFsError, type FsAdapter } from '../adapters/fs.ts';

/** An unwritten file is one log line: no overlay then restarts this daemon, the start goes on. */
export const writePlace = async (
  dataDir: string,
  dir: string,
  deps: {
    readonly fs: Pick<FsAdapter, 'writeBytes'>;
    readonly warn: (fields: { readonly why: string }, message: string) => void;
  },
): Promise<void> => {
  const place: DaemonPlace = { pid: process.pid, dir };
  try {
    await deps.fs.writeBytes(join(dataDir, DAEMON_PLACE_FILE), Buffer.from(JSON.stringify(place)));
  } catch (error) {
    deps.warn({ why: describeFsError(error) }, `${DAEMON_PLACE_FILE} not written`);
  }
};
