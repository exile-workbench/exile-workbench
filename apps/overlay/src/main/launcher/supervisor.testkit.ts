// Test kit of the supervisor tests (S16 R26-R32): a fake daemon process, a fake network and a fake clock. Test code only.
import { win32 } from 'node:path';
import { parseJsonText } from '@exile-workbench/contracts';
import { DAEMON_RESTART_EXIT_CODE } from '@exile-workbench/contracts/daemon-place';
import type { DaemonClientDeps } from '../daemon-client/client.ts';
import { NO_LOG, type DaemonLogRead } from './daemon-log.ts';
import type { LaunchOptions } from './launcher.ts';
import type { DaemonExit } from './spawn.ts';
import { createSupervisor } from './supervisor.ts';

/** A daemon running before the overlay: the process and build `daemon-place.json` and /status name, and how long its process outlives the port. */
export type ReusedDaemon = {
  readonly revision: string;
  /** Null = it wrote no daemon-place.json. */
  readonly dir: string | null;
  readonly holdsLockMs: number;
};

const DATA_DIR = 'C:\\ew-data';
const REUSED_PID = 4242;
/** The pid of the n-th spawned process. */
const pidOf = (n: number): number => 5000 + n;
/** What a daemon of the overlay under test names. */
export const OWN_PLACE = { revision: 'a'.repeat(40), dir: 'C:\\ew\\daemon' } as const;

const TOKEN = 'abababababababababababababababababababababababababababababababab';

/** Timers that fire only when the test advances the clock. */
const fakeClock = () => {
  const t = { now: 0 };
  const timers: { at: number; fire: () => void }[] = [];
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 200; i += 1) {
      await Promise.resolve();
    }
  };
  const advance = async (ms: number): Promise<void> => {
    const target = t.now + ms;
    await flush();
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const first = timers[0];
      if (first === undefined || first.at > target) {
        break;
      }
      timers.shift();
      t.now = first.at;
      first.fire();
      await flush();
    }
    t.now = target;
    await flush();
  };
  const wait = async (ms: number): Promise<void> =>
    new Promise<void>((resolve) => {
      timers.push({ at: t.now + ms, fire: resolve });
    });
  return { now: () => t.now, wait, advance, flush };
};

export type Proc = {
  readonly n: number;
  readonly exit: (exit: DaemonExit) => void;
  released: boolean;
  killed: boolean;
};

const response = (status: number, body: string) => ({
  status,
  text: async () => Promise.resolve(body),
  headers: { get: () => null, forEach: () => undefined },
});

export const exitOf = (code: number | null, stderr = ''): DaemonExit => ({
  code,
  stderr,
  error: null,
});

/**
 * One fake daemon: `up` answers /status (ready once the clock passes `readyAt`), `down` refuses the connection. Each
 * spawn calls `onSpawn`, which decides how that process behaves; POST /shutdown exits the current process with 0,
 * POST /restart with 75 (S7 R8a).
 */
/** What a spawn script may change: the fake daemon's answers and its log. */
export type Scene = {
  readonly now: () => number;
  /** The process answers /status from now on, ready from `readyAt`. */
  readonly comeUp: (readyAt: number) => void;
  readonly logs: (read: DaemonLogRead) => void;
  /** Runs `act` once the clock moved `ms` on. */
  readonly after: (ms: number, act: () => void) => void;
};

type Setup = {
  readonly onSpawn: (proc: Proc, w: Scene) => void;
  readonly upAtStart?: boolean;
  /** How long the n-th /status answer takes: a daemon that listens and is slow. Absent = at once. */
  readonly statusMs?: (n: number) => number;
  /** POST /shutdown or /restart closes the port but the process lives on until the test ends it (a stop past its drain). */
  readonly shutdownLeavesProcess?: boolean;
  /** Who the daemon up at the start is; absent = it names nothing. */
  readonly reused?: ReusedDaemon;
  /** What settings.json holds, read at each read; absent = no such file. */
  readonly settings?: Readonly<Record<string, unknown>>;
  /** The daemon on the port is of another data folder: it answers 401 to this folder's token. */
  readonly refusesToken?: true;
  /** The process list cannot be read. */
  readonly listFails?: true;
  /** The data folder's token file is missing. */
  readonly noToken?: true;
  /** Why ending a process fails; absent = it ends. */
  readonly killFails?: string;
  /** A route's own answer, its body merged over /status's; null = the kit's. */
  readonly answer?: (
    path: string,
    method: string,
    body: unknown,
  ) => { readonly status: number; readonly body: string | object } | null;
};

/** `holder`: who answers on the port, 0 = the daemon up at the start, n = the n-th spawned process. */
type Daemon = { up: boolean; readyAt: number; holder: number };

const REFUSED = 'connect ECONNREFUSED';

const statusAnswer = (
  setup: Setup,
  { daemon, now }: { readonly daemon: Readonly<Daemon>; readonly now: number },
  body: unknown,
) => {
  const { revision } = daemon.holder === 0 && setup.reused ? setup.reused : OWN_PLACE;
  const more = typeof body === 'object' ? body : {};
  return response(
    200,
    JSON.stringify({ protocol: 1, ready: now >= daemon.readyAt, revision, ...more }),
  );
};

// POST /shutdown (exit 0) or /restart (exit 75): a reused daemon stops, a stop past its drain only closes the port.
const stopBy = (
  setup: Setup,
  state: {
    readonly daemon: Readonly<Daemon>;
    readonly down: () => void;
    readonly procs: Proc[];
    readonly reusedStops: () => void;
  },
  code: number,
): void => {
  if (setup.reused !== undefined && state.daemon.holder === 0) {
    state.reusedStops();
    state.down();
  } else if (setup.shutdownLeavesProcess === true) {
    state.down();
  } else {
    state.procs.at(-1)?.exit(exitOf(code));
  }
};

const fakeNet = (
  setup: Setup,
  state: {
    readonly daemon: Readonly<Daemon>;
    readonly down: () => void;
    readonly calls: string[];
    readonly procs: Proc[];
    readonly reusedStops: () => void;
  },
  clock: Pick<ReturnType<typeof fakeClock>, 'now' | 'wait'>,
): DaemonClientDeps => ({
  fetch: async (url, init) => {
    // Asked again after a slow answer's wait: the daemon may have died meanwhile.
    const isUp = (): boolean => state.daemon.up;
    const path = new URL(url).pathname;
    state.calls.push(path);
    if (!isUp()) {
      throw new Error(REFUSED);
    }
    if (path !== '/status' && setup.refusesToken === true) {
      return Promise.resolve(response(401, '{"ok":false}'));
    }
    if (path === '/shutdown' || path === '/restart') {
      stopBy(setup, state, path === '/restart' ? DAEMON_RESTART_EXIT_CODE : 0);
      return Promise.resolve(response(200, '{"ok":true}'));
    }
    if (path === '/price') {
      return Promise.resolve(response(200, '{"ok":true}'));
    }
    const sent = parseJsonText(init.body ?? 'null');
    const own = setup.answer?.(path, init.method, sent.ok ? sent.value : null) ?? null;
    if (path !== '/status') {
      const { status, body } = own ?? { status: 404, body: {} };
      return Promise.resolve(
        response(status, typeof body === 'string' ? body : JSON.stringify(body)),
      );
    }
    const asked = state.calls.filter((call) => call === '/status').length;
    const ms = setup.statusMs?.(asked) ?? 0;
    if (ms > 0) {
      await clock.wait(ms);
    }
    if (!isUp()) {
      throw new Error(REFUSED);
    }
    return statusAnswer(setup, { daemon: state.daemon, now: clock.now() }, own?.body);
  },
  timeout: () => new AbortController().signal,
});

const fakeSpawn =
  (
    setup: Setup,
    state: { readonly daemon: Readonly<Daemon>; readonly down: () => void; readonly procs: Proc[] },
    scene: Scene,
  ) =>
  () => {
    const exited = Promise.withResolvers<DaemonExit>();
    const n = state.procs.length + 1;
    const proc: Proc = {
      n,
      exit: (exit) => {
        if (state.daemon.holder === n) {
          state.down();
        }
        exited.resolve(exit);
      },
      released: false,
      killed: false,
    };
    state.procs.push(proc);
    setup.onSpawn(proc, scene);
    return {
      pid: pidOf(n),
      exited: exited.promise,
      release: () => {
        proc.released = true;
      },
      kill: () => {
        proc.killed = true;
        proc.exit(exitOf(null));
      },
    };
  };

const placeText = (reused: ReusedDaemon | undefined): string | null =>
  reused === undefined || reused.dir === null
    ? null
    : JSON.stringify({ pid: REUSED_PID, dir: reused.dir });

const optionsOf = (
  lines: string[],
  { settings, noToken }: Pick<Setup, 'settings' | 'noToken'>,
  place: () => string | null,
): LaunchOptions => ({
  dataDir: DATA_DIR,
  nodeExe: 'exile-workbench-daemon.exe',
  bundle: `${OWN_PLACE.dir}\\daemon.mjs`,
  revision: OWN_PLACE.revision,
  log: (line) => lines.push(line),
  readText: (path) => {
    const files = new Map([
      ['daemon-token', noToken === true ? null : TOKEN],
      ['daemon-place.json', place()],
      ['settings.json', settings === undefined ? null : JSON.stringify(settings)],
    ]);
    const text = files.get(win32.basename(path)) ?? null;
    return text === null ? { ok: false, error: `ENOENT: ${path}` } : { ok: true, value: text };
  },
});

// The process of the daemon up at the start, as the launcher's process ports see it.
const reusedProcess = (setup: Setup, now: () => number) => {
  const state = { endsAt: Number.POSITIVE_INFINITY };
  /** Whether its number belongs to another program by now: the test sets it. */
  const number = { taken: false };
  const command = `node "${setup.reused?.dir ?? OWN_PLACE.dir}\\daemon.mjs" --data-dir "${DATA_DIR}"`;
  const alive = (pid: number): boolean => pid === REUSED_PID && now() < state.endsAt;
  const kills: number[] = [];
  return {
    kills,
    number,
    stops: (): void => {
      state.endsAt = now() + (setup.reused?.holdsLockMs ?? 0);
    },
    ports: {
      alive,
      daemons: async () => {
        if (setup.listFails === true) {
          return Promise.resolve(null);
        }
        const runs = setup.reused !== undefined && alive(REUSED_PID) && !number.taken;
        return Promise.resolve(runs ? [{ pid: REUSED_PID, command }] : []);
      },
      kill: (pid: number) => {
        kills.push(pid);
        return setup.killFails ?? null;
      },
    },
  };
};

export const world = (setup: Setup) => {
  const clock = fakeClock();
  const lines: string[] = [];
  const calls: string[] = [];
  const alerts: string[] = [];
  const procs: Proc[] = [];
  const daemon: Daemon = { up: setup.upAtStart === true, readyAt: 0, holder: 0 };
  const logRead: { value: DaemonLogRead } = { value: NO_LOG };
  const reused = reusedProcess(setup, clock.now);
  const down = (): void => {
    daemon.up = false;
  };
  const scene: Scene = {
    now: clock.now,
    comeUp: (readyAt) => {
      daemon.up = true;
      daemon.readyAt = readyAt;
      daemon.holder = procs.length;
    },
    logs: (read) => {
      logRead.value = read;
    },
    after: (ms, act) => {
      clock.wait(ms).then(act, () => undefined);
    },
  };
  const supervisor = createSupervisor({
    options: optionsOf(lines, setup, () =>
      daemon.holder === 0
        ? placeText(setup.reused)
        : JSON.stringify({ pid: pidOf(daemon.holder), dir: OWN_PLACE.dir }),
    ),
    ports: {
      spawn: fakeSpawn(setup, { daemon, down, procs }, scene),
      wait: clock.wait,
      now: clock.now,
      net: fakeNet(setup, { daemon, down, calls, procs, reusedStops: reused.stops }, clock),
      ...reused.ports,
    },
    daemonLog: () => logRead.value,
    alert: (text) => alerts.push(text),
  });
  const w = {
    clock,
    lines,
    calls,
    alerts,
    procs,
    kills: reused.kills,
    reusedNumber: reused.number,
    daemon,
    logRead,
    supervisor,
    reusedPid: REUSED_PID,
  };
  return w;
};
export type World = ReturnType<typeof world>;

/** The process comes up at once and answers ready after `ms`. */
export const readyAfter =
  (ms: number) =>
  (_proc: Proc, w: Scene): void => {
    w.comeUp(w.now() + ms);
  };
