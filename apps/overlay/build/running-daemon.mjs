// The daemon that holds the files a daemon build replaces (S16 R33, amended 23.12.2026): the one of the user's data folder, when it runs from this checkout's dist. A daemon of another folder or another checkout is none. Exports runningDaemon.
import { createClock } from '../src/adapters/clock.ts';
import { connectDaemon } from '../src/main/launcher/launcher.ts';
import { processPorts } from '../src/main/launcher/spawn.ts';
import { findDaemon, runsFrom, stopDaemon } from '../src/main/launcher/stop-daemon.ts';
import { readText } from '../src/main/read-text.ts';

/** `refused`: settings.json cannot be read, so its port is not known. */
/** @typedef {import('../src/main/launcher/stop-daemon.ts').StopOutcome['kind'] | 'refused'} Stopped */
/** @typedef {{ readonly pid: number; readonly stop: () => Promise<Stopped> }} RunningDaemon */

/**
 * Its process and the overlay's own stop (S6 R25). Null = nothing to stop. When the process list cannot be read the one
 * daemon-place.json names is asked all the same: only this folder's daemon takes the token.
 * @param {{ readonly dataDir: string; readonly dist?: string }} where `dist` absent = whichever copy it runs from (S38 R22)
 * @param {typeof processPorts} [processes]
 * @returns {Promise<RunningDaemon | null>}
 */
export const runningDaemon = async ({ dataDir, dist }, processes = processPorts) => {
  const options = { dataDir, readText, log: () => undefined };
  const found = await findDaemon(options, processes);
  if (
    found === 'none' ||
    found === 'unknown' ||
    (dist !== undefined && !runsFrom(found.command, dist))
  ) {
    return null;
  }
  const clock = createClock();
  return {
    pid: found.pid,
    stop: async () => {
      const connection = connectDaemon(options, {});
      if (!connection.ok) {
        return 'refused';
      }
      const ports = { wait: clock.wait, now: clock.monoMs, ...processes };
      return (await stopDaemon(connection.client, options, ports)).kind;
    },
  };
};
