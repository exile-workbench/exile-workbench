// The daemon supervisor (S16 R26-R32, S6 R25 amended 09.12.2026), a State machine over the launcher's probe and spawn: a slow start is waited for in a visible `starting` state, a failure names its cause and retries on demand, a started daemon that crashes is restarted with a bounded backoff, a deliberate stop never is, a daemon that ends itself for a restart (POST /restart) is started again at once. Exports READY_BOUND_MS, createSupervisor, withPriceCause, the DeliberateRestart seam.
import type { Result } from '@exile-workbench/contracts';
import { DAEMON_RESTART_EXIT_CODE } from '@exile-workbench/contracts/daemon-place';
import type { DaemonClient } from '../daemon-client/client.ts';
import { join } from 'node:path';
import { privatePath, type DaemonLogRead } from './daemon-log.ts';
import { exitCodeText } from './exit-code.ts';
import { ownReusedDaemon } from './daemon-place.ts';
import { connectDaemon, cutRead, exitReason, readStatus } from './launcher.ts';
import type { DaemonExit } from './spawn.ts';
import { EXIT_WITHIN_MS, processGone } from './stop-daemon.ts';
import { isChilds, quitOf } from './supervisor-quit.ts';
import {
  createCore,
  seconds,
  trackChild,
  viewText,
  type Child,
  type Core,
  type DaemonView,
  type SupervisorDeps,
} from './supervisor-state.ts';

const POLL_MS = 250;
/** R26, A1: how long a living child may take to answer ready (a store check and repair after a hard hang). @public */
export const READY_BOUND_MS = 180_000;
/** R26: an ask waits for a starting daemon at most this long from the start, as the old 10 s launch did. */
const ASK_WAIT_MS = 10_000;
/** R28, A2: one backoff per restart in a row; one more crash than these stops the restarts. */
const BACKOFF_MS = [1000, 5000, 15_000] as const;
/** R29a (review W2): asked-for restarts in a row, each within STABLE_MS of the last ready, before the supervisor gives up. */
const ASKED_RESTARTS_MAX = 3;
/** R28: a daemon ready this long has its crash count reset. */
const STABLE_MS = 300_000;
/** R31: a reused daemon's probe period and the misses in a row that mean it is gone. */
const REUSED_PROBE_MS = 5000;
const REUSED_MISSES = 3;

/**
 * R30: the deliberate restart seam (a settings change that needs one). Never counted as a crash. `reusedToo` (S38 R17):
 * a reused daemon of this very build and folder is restarted as well; any other one is refused.
 */
export type DeliberateRestart = (
  why: string,
  options?: { readonly reusedToo: boolean },
) => Promise<Result<undefined, string>>;

export type Supervisor = {
  readonly start: () => void;
  readonly view: () => DaemonView;
  readonly onChange: (listener: (view: DaemonView) => void) => void;
  /** The view once it is no longer `starting`, or at once when the start is older than 10 s (R26). */
  readonly awaitSettled: () => Promise<DaemonView>;
  /** R27: a failed view launches again; any other view is left alone. */
  readonly retry: () => void;
  readonly restart: DeliberateRestart;
  /** Stops every watch and restart without stopping the daemon (a game switch leaves it running). */
  readonly detach: () => void;
  /** S6 R25's quit: detach, then stop the daemon this overlay uses, started or reused, unless keepRunning. */
  readonly quit: () => Promise<void>;
};

/** R32: a price hop the daemon dropped answers why and that a new ask is the retry, never a bare socket error. */
export const withPriceCause = (client: DaemonClient, state: () => string | null): DaemonClient => ({
  ...client,
  price: async (body, from) => {
    const reply = await client.price(body, from);
    if (reply.kind !== 'unreachable') {
      return reply;
    }
    // W5: the socket's own words (`fetch failed: other side closed`) stay out of the user's line.
    const now = state();
    const tail = now === null ? '' : ` ${now}`;
    return {
      kind: 'unreachable',
      cause: `The daemon did not answer this price check. Ask again.${tail}`,
    };
  },
});

const causeOf = (exit: DaemonExit, read: DaemonLogRead, child: Child): string => {
  const head = child.ready.get() ? `exit code ${exitCodeText(exit.code)}` : exitReason(exit);
  return read.lastLine === null ? head : `${head}, last log line: ${read.lastLine}`;
};

// Polls /status until ready, the child's exit (onExit owns it) or the bound; the bound leaves the process running.
const awaitChild = async (core: Core, gen: number, child: Child): Promise<void> => {
  const client = core.connection.get()?.client;
  const start = core.ports.now();
  while (client !== undefined && core.ports.now() - start < READY_BOUND_MS) {
    const read = await Promise.race([readStatus(client), child.exited]);
    const own = read === 'ready' && (await isChilds(core, child, child.exited));
    if (!core.current(gen) || child.exit.get() !== null || read === 'exited') {
      return;
    }
    if (own) {
      child.ready.put(true);
      child.spawned.release();
      core.readyAt.put(core.ports.now());
      core.options.log('launcher: the daemon is ready');
      core.set({ kind: 'running', origin: 'started', client });
      return;
    }
    await Promise.race([core.ports.wait(POLL_MS), child.exited]);
  }
  if (child.exit.get() === null) {
    const { lastLine } = core.daemonLog(child.sinceWall);
    const line = lastLine === null ? '' : `, last log line: ${lastLine}`;
    const bound = seconds(READY_BOUND_MS);
    core.fail(
      gen,
      `the daemon started ${bound} s ago and is still not ready, its process runs${line}`,
    );
  }
};

const spawnAndAwait = async (
  core: Core,
  gen: number,
  { mode, asked }: Pick<Child, 'mode' | 'asked'>,
): Promise<void> => {
  const { options } = core;
  const spawned = core.ports.spawn({
    nodeExe: options.nodeExe,
    bundle: options.bundle,
    dataDir: options.dataDir,
  });
  const child = trackChild(spawned, { sinceWall: core.nowWall(), mode, asked });
  core.child.put(child);
  spawned.exited.then(
    (exit) => {
      child.exit.put(exit);
      core.background(onExit(core, child, exit));
    },
    (error: unknown) => {
      core.fail(core.gen.get(), `the daemon's exit was unreadable: ${String(error)}`);
    },
  );
  await awaitChild(core, gen, child);
};

function crashed(core: Core, cause: string): void {
  const now = core.ports.now();
  const readyAt = core.readyAt.get();
  const streak = readyAt !== null && now - readyAt >= STABLE_MS ? 0 : core.crashes.get();
  core.readyAt.put(null);
  core.crashes.put(streak + 1);
  const gen = core.next();
  const backoff = BACKOFF_MS[streak];
  if (backoff === undefined) {
    const reason = `The daemon stopped ${String(streak + 1)} times in a row and was not restarted`;
    core.fail(gen, reason, `last: ${cause}`);
    // W6: the notification says what happened and where the log is, never the log's own line.
    core.alert(`${reason}. Its log is in ${privatePath(join(core.options.dataDir, 'logs'))}.`);
    return;
  }
  const restarting = { attempt: streak + 1, of: BACKOFF_MS.length, cause };
  const view = { kind: 'starting', sinceMs: now, restarting } as const;
  core.options.log(`launcher: ${viewText(view, now)}`);
  core.set(view);
  core.background(
    core.ports.wait(backoff).then(async () => {
      if (core.current(gen)) {
        await spawnAndAwait(core, gen, { mode: 'restart', asked: null });
      }
    }),
  );
}

// One more restart the daemon asked for, in a row: those within STABLE_MS of the last ready add up, one the overlay sent
// itself (R30) does not count.
const countRestart = (core: Core): number => {
  const readyAt = core.readyAt.get();
  core.readyAt.put(null);
  if (core.ownRestart.get()) {
    core.ownRestart.put(false);
    core.crashes.put(0);
    return 0;
  }
  const streak =
    readyAt !== null && core.ports.now() - readyAt >= STABLE_MS ? 0 : core.restarts.get();
  core.restarts.put(streak + 1);
  return streak;
};

// The daemon ended itself for a restart (POST /restart, R29a): started again at once, never a crash; a fourth in a row,
// each within STABLE_MS of the last ready, is refused with one alert, as crashed() bounds the crashes.
function askedRestart(core: Core): void {
  const streak = countRestart(core);
  const gen = core.next();
  if (streak >= ASKED_RESTARTS_MAX) {
    const reason = `The daemon asked for ${String(streak + 1)} restarts in a row and was not restarted`;
    core.fail(gen, reason);
    core.alert(`${reason}. Its log is in ${privatePath(join(core.options.dataDir, 'logs'))}.`);
    return;
  }
  core.options.log('launcher: the daemon asked for a restart, starting it again');
  core.set({ kind: 'starting', sinceMs: core.ports.now(), restarting: null });
  core.background(spawnAndAwait(core, gen, { mode: 'restart', asked: null }));
}

// Every exit of the current child lands here once: the overlay's own stops are skipped, a stop the daemon logged is
// never healed (R29), one beside a daemon that answers leaves that daemon reused, a launch child's early exit fails the launch (R26), any other exit is a crash (R28).
async function onExit(core: Core, child: Child, exit: DaemonExit): Promise<void> {
  const unasked = (): boolean =>
    core.child.get() !== child || child.deliberate.get() || core.quitting.get();
  if (unasked() || (await reusedInstead(core, child)) || unasked()) {
    return;
  }
  if (child.ready.get() && exit.code === DAEMON_RESTART_EXIT_CODE) {
    askedRestart(core);
    return;
  }
  const read = core.daemonLog(child.sinceWall);
  const cause = causeOf(exit, read, child);
  if (child.ready.get() && (exit.code === 0 || read.stopping)) {
    core.fail(core.next(), `the daemon was stopped (${cause}) and is not restarted`);
    return;
  }
  if (child.ready.get() || child.mode === 'restart') {
    crashed(core, cause);
    return;
  }
  core.fail(core.gen.get(), cause);
}

const watchReused = async (core: Core, gen: number, client: DaemonClient): Promise<void> => {
  let misses = 0;
  while (misses < REUSED_MISSES) {
    await core.ports.wait(REUSED_PROBE_MS);
    if (!core.current(gen)) {
      return;
    }
    // The read's own deadline, never the launch's 1000 ms cut: a slow daemon is not gone.
    misses = (await readStatus(client)) === 'none' ? misses + 1 : 0;
    if (!core.current(gen)) {
      return;
    }
  }
  core.options.log(
    `launcher: the reused daemon missed ${String(REUSED_MISSES)} probes, launching again`,
  );
  await launch(core);
};

const reuse = (
  core: Core,
  gen: number,
  held: { readonly client: DaemonClient; readonly port: number },
): void => {
  core.options.log(`launcher: reusing the daemon on port ${String(held.port)}`);
  core.child.put(null);
  core.set({ kind: 'running', origin: 'reused', client: held.client });
  core.background(watchReused(core, gen, held.client));
};

// R26: a launch child that exits beside a daemon that took the launch probe and answered late leaves that one
// reused, when it still answers. A refused probe has settled `asked` as 'none', so this waits (at most the client's hop
// deadline) only for a port that took the connection.
async function reusedInstead(core: Core, child: Child): Promise<boolean> {
  const gen = core.gen.get();
  const held = core.connection.get();
  if (held === null || child.asked === null || (await child.asked) === 'none') {
    return false;
  }
  if ((await readStatus(held.client)) === 'none' || !core.current(gen) || child.deliberate.get()) {
    return false;
  }
  reuse(core, gen, held);
  return true;
}

// S6 R25's first start, a retry and a vanished reused daemon's replacement: resume a living child, else probe, reuse
// or spawn. One client per port, so presence and the bus keep the one they were handed across restarts.
async function launch(core: Core): Promise<void> {
  const gen = core.next();
  core.set({ kind: 'starting', sinceMs: core.ports.now(), restarting: null });
  const waiting = core.child.get();
  if (waiting !== null && waiting.exit.get() === null && !waiting.ready.get()) {
    core.options.log('launcher: still waiting for the daemon this overlay started');
    await awaitChild(core, gen, waiting);
    return;
  }
  const connection = connectDaemon(core.options, core.ports);
  if (!connection.ok) {
    core.fail(gen, connection.reason);
    return;
  }
  const held = core.connection.get();
  const client = held?.port === connection.port ? held.client : connection.client;
  core.connection.put({ client, port: connection.port });
  const asked = readStatus(client);
  const answered = (await cutRead(asked, core.ports)) !== 'none';
  if (!core.current(gen)) {
    return;
  }
  if (answered) {
    reuse(core, gen, { client, port: connection.port });
    return;
  }
  core.options.log(`launcher: starting the daemon on port ${String(connection.port)}`);
  await spawnAndAwait(core, gen, { mode: 'launch', asked });
}

/**
 * R30 (amended 19.12.2026, review W4): the overlay's restart takes the Hub's one way, POST /restart and the daemon's
 * own exit 75. A started daemon is spawned again by onExit (askedRestart); a reused one has no exit watch, so its
 * process is waited for and spawned here (`spawn`).
 */
const restartThroughDaemon = async (
  core: Core,
  client: DaemonClient,
  after: { readonly ended: () => Promise<unknown>; readonly spawn: boolean },
): Promise<Result<undefined, string>> => {
  const gen = core.next();
  core.set({ kind: 'starting', sinceMs: core.ports.now(), restarting: null });
  const settled = core.settled();
  const sent = await client.restart();
  if (sent.kind !== 'answer') {
    core.options.log(`launcher: restart: POST /restart not delivered: ${sent.cause}`);
  }
  const gone = await Promise.race([
    after.ended().then(() => true),
    core.ports.wait(EXIT_WITHIN_MS).then(() => false),
  ]);
  if (!gone) {
    core.ownRestart.put(false);
    const reason = `restart: the daemon still runs ${seconds(EXIT_WITHIN_MS)} s after POST /restart`;
    core.fail(gen, reason);
    return { ok: false, error: reason };
  }
  if (after.spawn && core.current(gen)) {
    core.crashes.put(0);
    await spawnAndAwait(core, gen, { mode: 'launch', asked: null });
  } else {
    await Promise.race([settled, core.ports.wait(READY_BOUND_MS)]);
  }
  const view = core.view();
  return view.kind === 'running'
    ? { ok: true, value: undefined }
    : { ok: false, error: viewText(view, core.ports.now()) };
};

const restartOf =
  (core: Core): DeliberateRestart =>
  async (why, options) => {
    const view = core.view();
    if (view.kind !== 'running') {
      return { ok: false, error: `${why}: not restarted, ${viewText(view, core.ports.now())}` };
    }
    if (view.origin === 'reused' && options?.reusedToo === true) {
      const own = await ownReusedDaemon(core.options, core.ports, view.client);
      if (!own.ok) {
        return { ok: false, error: `${why}: not restarted, ${own.error}` };
      }
      core.options.log(`launcher: ${why}, restarting the daemon found running`);
      return restartThroughDaemon(core, view.client, {
        ended: async () => processGone(own.value, core.ports),
        spawn: true,
      });
    }
    if (view.origin === 'reused') {
      core.options.log(`launcher: ${why}, it applies at the daemon's next start`);
      return { ok: true, value: undefined };
    }
    const child = core.child.get();
    if (child === null) {
      return { ok: false, error: `${why}: not restarted, no process of this overlay` };
    }
    core.ownRestart.put(true);
    core.options.log(`launcher: ${why}, restarting the daemon`);
    return restartThroughDaemon(core, view.client, {
      ended: async () => child.exited,
      spawn: false,
    });
  };

const awaitSettledOf = (core: Core) => async (): Promise<DaemonView> => {
  const view = core.view();
  const left = view.kind === 'starting' ? ASK_WAIT_MS - (core.ports.now() - view.sinceMs) : 0;
  if (left > 0) {
    await Promise.race([core.settled(), core.ports.wait(left)]);
  }
  return core.view();
};

export const createSupervisor = (deps: SupervisorDeps): Supervisor => {
  const core = createCore(deps);
  const detach = (): void => {
    core.quitting.put(true);
    core.next();
    // The quit itself awaits the first running state (mount.ts): with none to come, `stopped` ends that wait.
    core.set({ kind: 'stopped' });
  };
  return {
    start: () => {
      core.background(launch(core));
    },
    view: core.view,
    onChange: core.onChange,
    awaitSettled: awaitSettledOf(core),
    retry: () => {
      if (core.view().kind === 'failed' && !core.quitting.get()) {
        core.crashes.put(0);
        core.background(launch(core));
      }
    },
    restart: restartOf(core),
    detach,
    quit: async () => quitOf(core, detach),
  };
};
