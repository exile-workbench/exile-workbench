// What the routes and the tray see of the supervisor (S16 R26-R28, R12 amended 09.12.2026): mount's `daemon()` answer and the tray actions that follow each state. Exports superviseDaemon, daemonDoor, firstRunning.
import type { Clock } from '../../adapters/clock.ts';
import type { DaemonDown } from '@exile-workbench/contracts';
import type { EwDaemon } from '../ew-routes.ts';
import { fileTail, readDaemonLog } from './daemon-log.ts';
import type { LaunchOptions, LaunchPorts } from './launcher.ts';
import { setTrayActions, type LauncherActions } from './tray-actions.ts';
import { seconds, viewText, type DaemonView } from './supervisor-state.ts';
import { createSupervisor, withPriceCause, type Supervisor } from './supervisor.ts';

type Door = Pick<Supervisor, 'view' | 'awaitSettled' | 'retry'>;

/** S16 R34: the supervisor's state as main's typed 502 member; a stopped overlay reads as failed. */
const downOf = (view: Exclude<DaemonView, { kind: 'running' }>, now: number): DaemonDown => {
  if (view.kind !== 'starting') {
    return { state: 'failed', elapsedSec: 0, attempt: null, of: null };
  }
  const elapsedSec = Number(seconds(now - view.sinceMs));
  const r = view.restarting;
  return r === null
    ? { state: 'starting', elapsedSec, attempt: null, of: null }
    : { state: 'restarting', elapsedSec, attempt: r.attempt, of: r.of };
};

/** S16 R27: what a press does on a failed daemon, said where the failure is shown. */
const PRESS_AGAIN = 'Press the price key again to start it.';

/**
 * What a view answers the routes with: the running client (its price hop naming a dropped daemon), else the state,
 * typed; a failed one carries the retry a price ask runs (R27), which answers whatever the retry began.
 */
const answerOf = (supervisor: Door, view: DaemonView, now: () => number): EwDaemon => {
  if (view.kind === 'running') {
    const notRunning = (): string | null => {
      const later = supervisor.view();
      return later.kind === 'running' ? null : viewText(later, now());
    };
    return { kind: 'running', client: withPriceCause(view.client, notRunning) };
  }
  const daemon = downOf(view, now());
  if (view.kind !== 'failed') {
    return { kind: 'failed', reason: viewText(view, now()), daemon };
  }
  return {
    kind: 'failed',
    reason: `${view.reason}. ${PRESS_AGAIN}`,
    ...(view.detail === undefined ? {} : { detail: view.detail }),
    daemon,
    retry: () => {
      supervisor.retry();
      return answerOf(supervisor, supervisor.view(), now);
    },
  };
};

/**
 * The routes' daemon: the running client (its price hop naming a dropped daemon), else the state, typed. A failed state
 * starts again only from the user's price ask (ew-routes calls `retry`), never from the panel's status reads.
 */
export const daemonDoor = (supervisor: Door, now: () => number) => async (): Promise<EwDaemon> =>
  answerOf(supervisor, await supervisor.awaitSettled(), now);

/** The tray's two items per state: the Configure UI while running, the state's words otherwise, a retry when failed. */
const followTray = (deps: {
  readonly supervisor: Door;
  readonly now: () => number;
  readonly notice: (text: string) => void;
  readonly setActions: (actions: LauncherActions) => void;
  /** The Configure UI's actions once wired, null before the first running state. */
  readonly running: () => LauncherActions | null;
}): ((view: DaemonView) => void) => {
  const say = (): void => {
    const view = deps.supervisor.view();
    if (view.kind === 'failed') {
      deps.notice(`the daemon is not running: ${view.reason}. Starting it again`);
      deps.supervisor.retry();
      return;
    }
    deps.notice(viewText(view, deps.now()));
  };
  const stated: LauncherActions = { configure: say, openHub: say };
  return (view) => {
    const running = view.kind === 'running' ? deps.running() : null;
    if (view.kind !== 'stopped') {
      deps.setActions(running ?? stated);
    }
  };
};

/** The first running state, or null once the supervisor stopped first: what presence and the bus start on. */
export const firstRunning = async (
  supervisor: Pick<Supervisor, 'view' | 'onChange'>,
): Promise<Extract<DaemonView, { kind: 'running' }> | null> =>
  new Promise((resolve) => {
    const check = (view: DaemonView): void => {
      if (view.kind === 'running') {
        resolve(view);
      } else if (view.kind === 'stopped') {
        resolve(null);
      }
    };
    supervisor.onChange(check);
    check(supervisor.view());
  });

/** S16 R26-R31: the supervisor over the install's paths, its exits read against the daemon's own log, the tray following it. */
export const superviseDaemon = (deps: {
  readonly options: LaunchOptions;
  readonly ports: LaunchPorts;
  readonly clock: Pick<Clock, 'nowMs' | 'monoMs'>;
  readonly host: {
    readonly notice: (text: string) => void;
    readonly alert: ((text: string) => void) | undefined;
  };
  /** The Configure UI's tray actions once wired: the tray goes back to them each time the daemon runs again. */
  readonly ui: { readonly actions: LauncherActions | null };
}): Supervisor => {
  const { options, clock, host } = deps;
  const supervisor = createSupervisor({
    options,
    ports: deps.ports,
    daemonLog: (sinceMs) =>
      readDaemonLog({
        dataDir: options.dataDir,
        sinceMs,
        nowMs: clock.nowMs(),
        readTail: fileTail,
      }),
    nowWall: clock.nowMs,
    alert: host.alert ?? ((): void => undefined),
  });
  supervisor.onChange(
    followTray({
      supervisor,
      now: clock.monoMs,
      notice: host.notice,
      setActions: setTrayActions,
      running: () => deps.ui.actions,
    }),
  );
  supervisor.start();
  return supervisor;
};
