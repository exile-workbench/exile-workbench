// The supervisor's quit (S6 R25, amended 23.12.2026): the daemon the overlay uses stops with it, started or reused, unless settings.json keeps it; one that outlives its stop is ended. Exports quitOf, isChilds.
import type { DaemonClient } from '../daemon-client/client.ts';
import { placeOf } from './daemon-place.ts';
import { keepsRunning } from './launcher.ts';
import { askToStop, awaitStop, findDaemon, stopDaemon } from './stop-daemon.ts';
import type { Child, Core } from './supervisor-state.ts';

// R26: whether an answer on the port can be this child's. The process daemon-place.json names is sure; without it, one
// whose launch probe was refused. A daemon that took the probe and answered late, or has not yet, holds the port itself.
export const isChilds = async (
  core: Core,
  child: Child,
  until: Promise<unknown>,
): Promise<boolean> => {
  const pid = placeOf(core.options)?.pid;
  return (
    (pid !== undefined && pid === child.spawned.pid) ||
    child.asked === null ||
    (await Promise.race([child.asked, until])) === 'none'
  );
};

const LEFT = {
  another: 'the daemon on the port is of another data folder, left running',
  'no-token':
    "the daemon's token file cannot be read, so it was not asked to stop: one that runs is left running",
  unknown:
    'the process list cannot be read, so whether a daemon still runs is not known: one that does is left running',
} as const;

// The process this overlay spawned: POST /shutdown, then its exit. One not yet ready may not listen, so an ask that is
// not heard ends it at once: detached, it would outlive the overlay.
const stopChild = async (core: Core, child: Child, client: DaemonClient): Promise<void> => {
  const { options, ports } = core;
  const ask = async () => askToStop(client, options.log);
  const alive = (): boolean => child.exit.get() === null;
  const wait = async (ms: number): Promise<void> => {
    await Promise.race([child.exited, ports.wait(ms)]);
  };
  const first = await ask();
  const end =
    first === 'stopping' || child.ready.get()
      ? await awaitStop(first, { alive, ask }, { now: ports.now, wait })
      : 'runs';
  if (end === 'another' || end === 'no-token') {
    options.log(`launcher: quit: ${LEFT[end]}`);
  }
  if (end === 'runs' && alive()) {
    options.log('launcher: quit: the daemon did not stop when asked, ending its process');
    child.spawned.kill();
  }
};

// Looked for once more: a process that ended meanwhile may have left its number to another program.
const endFound = async (core: Core, pid: number): Promise<void> => {
  const { options, ports } = core;
  const found = await findDaemon(options, ports);
  if (found === 'unknown' || (found !== 'none' && !found.sure)) {
    options.log(`launcher: quit: ${LEFT.unknown}`);
  } else if (found !== 'none' && found.pid === pid) {
    options.log(
      `launcher: quit: the daemon did not stop when asked, ending process ${String(pid)}`,
    );
    const failure = ports.kill?.(pid) ?? null;
    if (failure !== null) {
      options.log(`launcher: quit: process ${String(pid)} was not ended, left running: ${failure}`);
    }
  }
};

// The daemon that is no child of this overlay: a reused one, or one started from outside in its place.
const stopFound = async (core: Core, client: DaemonClient): Promise<void> => {
  const stopped = await stopDaemon(client, core.options, core.ports);
  if (stopped.kind === 'runs') {
    await endFound(core, stopped.pid);
  } else if (stopped.kind !== 'gone') {
    core.options.log(`launcher: quit: ${LEFT[stopped.kind]}`);
  }
};

// S6 R25 (amended 23.12.2026): the daemon this overlay uses stops with it unless keepRunning, whoever started it and
// whatever the view says: a daemon replaced from outside leaves the view `failed` while the new one answers.
export const quitOf = async (core: Core, detach: () => void): Promise<void> => {
  const child = core.child.get();
  child?.deliberate.put(true);
  detach();
  const client = core.connection.get()?.client;
  if (client === undefined || keepsRunning(core.options)) {
    return;
  }
  if (child !== null && child.exit.get() === null) {
    if (child.ready.get() || (await isChilds(core, child, Promise.resolve()))) {
      await stopChild(core, child, client);
      return;
    }
    // AC25: a process beside a late daemon goes first, or it would take the lock that daemon frees.
    child.spawned.kill();
    await child.exited;
  }
  await stopFound(core, client);
};
