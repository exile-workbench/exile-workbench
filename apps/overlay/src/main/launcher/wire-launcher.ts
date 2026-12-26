// The launcher's wiring (S16 R9, R10, R12, R23, R26-R31), moved out of mount.ts unchanged but for R30's restart seam: the supervisor once the old-overlay check is done, the Configure UI and the first-start fill at its first running state, guided by first-start.ts (S38 R15-R17). Exports wireLauncher, startLauncher.
import { SESSION_LOGIN_QUERY } from '@exile-workbench/contracts/session-login';
import type { Clock } from '../../adapters/clock.ts';
import type { DaemonClient } from '../daemon-client/client.ts';
import { messageOf } from '../error-text.ts';
import { createLauncherUi, type LauncherElectron } from './configure-window.ts';
import { firstRunning, superviseDaemon } from './daemon-door.ts';
import type { GameProfile } from '../host-config.ts';
import { guideFirstStart } from './first-start.ts';
import { createIdentitySignIn, type IdentitySignIn } from './identity-sign-in.ts';
import type { LaunchOptions, LaunchPorts } from './launcher.ts';
import { HOME_PARTITION, TRADE_LOGIN } from './login-places.ts';
import type { TradeLogin, TradeLoginDeps } from './login-window.ts';
import type { DaemonView } from './supervisor-state.ts';
import type { DeliberateRestart, Supervisor } from './supervisor.ts';
import {
  notRunningActions,
  setTrayActions,
  setTraySignIns,
  type LauncherActions,
} from './tray-actions.ts';

/** The trade site's login window, built by createTradeLogin over the real Electron. */
export type LoginOffer = {
  readonly build: (deps: TradeLoginDeps) => TradeLogin;
  readonly notice: (text: string) => void;
};

type LauncherUi = ReturnType<typeof createLauncherUi>;

/** The daemon client members the launcher wiring uses. */
type LauncherClient = Pick<
  DaemonClient,
  | 'status'
  | 'leagues'
  | 'trade'
  | 'account'
  | 'settings'
  | 'putSettings'
  | 'shutdown'
  | 'saveSession'
  | 'hubUrl'
  | 'configureUrl'
  | 'plugin'
>;

/** A settled launch as the wiring reads it: the supervisor's settled view meets it. */
type SettledLaunch =
  | {
      readonly kind: 'running';
      readonly origin: 'started' | 'reused';
      readonly client: LauncherClient;
    }
  | { readonly kind: 'failed'; readonly reason: string };

type LauncherWiring = {
  readonly electron: LauncherElectron;
  /** S16 R50: absent = the Configure page offers no login window. */
  readonly login?: LoginOffer | undefined;
  readonly options: Pick<LaunchOptions, 'log'>;
  /** S16 R10 through R30's seam: a started daemon is restarted on purpose, a reused one only told. */
  readonly restart: DeliberateRestart;
  /** The brand .ico for the Configure window (install-paths.ts). */
  readonly icon: string;
  readonly setActions: (actions: LauncherActions) => void;
  /** A desktop notification that takes no focus (S16 R28); absent = none. */
  readonly alert: ((text: string) => void) | undefined;
  readonly wait: (ms: number) => Promise<void>;
  /** The chosen game: its league is the one a first start fills and the Configure page names. */
  readonly game: GameProfile;
};

export type Wired = {
  /** The Configure UI to destroy at quit, null for a failed launch. */
  readonly ui: LauncherUi | null;
  /** Settles once the first-start fill and its restart are done; never rejects. */
  readonly filled: Promise<void>;
  /** S48 R40 to R43: the sign-in of the plugins' identities, null without a login window or a launch. */
  readonly signIn: IdentitySignIn | null;
};

// S48 R40: the tray's items over the same login window builder; home's partition and store are never handed to it.
const signInOf = (wiring: LauncherWiring, client: LauncherClient): IdentitySignIn | null => {
  const offer = wiring.login;
  if (offer === undefined) {
    return null;
  }
  const signIn = createIdentitySignIn({
    hop: client.plugin,
    build: offer.build,
    base: {
      places: TRADE_LOGIN,
      icon: wiring.icon,
      client,
      wait: wiring.wait,
      log: wiring.options.log,
      notice: offer.notice,
    },
    setItems: (items) => {
      setTraySignIns(
        items.map((item) => ({
          label: `Sign in: ${item.title}`,
          click: () => {
            signIn.open(item);
          },
        })),
      );
    },
  });
  return signIn;
};

/**
 * S16 R9, R10, R12, R23: once the launch settled the tray actions are set at once (a failed launch's name the reason),
 * then the first-start fill runs once and, on a write that needs one, the restart (a reused daemon is only told).
 */
export const wireLauncher = (settled: SettledLaunch, wiring: LauncherWiring): Wired => {
  if (settled.kind !== 'running') {
    wiring.setActions(notRunningActions(settled.reason));
    return { ui: null, filled: Promise.resolve(), signIn: null };
  }
  const { client } = settled;
  const log = wiring.options.log;
  const login = wiring.login?.build({
    places: TRADE_LOGIN,
    partition: HOME_PARTITION,
    icon: wiring.icon,
    client,
    wait: wiring.wait,
    log,
    notice: wiring.login.notice,
    saved: () => {
      ui.sessionSaved();
    },
  });
  const offered = login === undefined ? '' : `&${SESSION_LOGIN_QUERY}=1`;
  const ui = createLauncherUi({
    electron: wiring.electron,
    urls: {
      hubUrl: client.hubUrl,
      configureUrl: `${client.configureUrl}?game=${wiring.game}${offered}`,
    },
    log,
    icon: wiring.icon,
    ...(login === undefined ? {} : { login: login.open }),
  });
  wiring.setActions({ configure: ui.configure, openHub: ui.openHub });
  const open = { yes: true };
  const filled = guideFirstStart({
    client,
    game: wiring.game,
    reused: settled.origin === 'reused',
    log,
    alert: wiring.alert ?? ((): void => undefined),
    configure: ui.configure,
    restart: wiring.restart,
    wait: wiring.wait,
    active: () => open.yes,
  }).catch((error: unknown) => {
    log(`launcher: first start fill failed: ${messageOf(error)}`);
  });
  const signIn = signInOf(wiring, client);
  const destroy = (): void => {
    open.yes = false;
    login?.destroy();
    signIn?.destroy();
    ui.destroy();
  };
  return { ui: { ...ui, destroy }, filled, signIn };
};

type Launcher = {
  /** The supervisor, null when the start failed before it. */
  readonly supervisor: Promise<Supervisor | null>;
  /** The first running state, null when none came before the quit. */
  readonly running: Promise<Extract<DaemonView, { kind: 'running' }> | null>;
  readonly launcher: Promise<Wired | null>;
  /** Rejects as the start before it did. */
  readonly supervised: Promise<Supervisor>;
};

/** Starts the supervisor after `ready` and wires the Configure UI at the first running state. */
export const startLauncher = (deps: {
  readonly ready: Promise<unknown>;
  readonly options: () => LaunchOptions;
  readonly ports: LaunchPorts;
  readonly clock: Pick<Clock, 'nowMs' | 'monoMs'>;
  readonly host: {
    readonly electron: LauncherElectron;
    readonly login?: LoginOffer['build'] | undefined;
    readonly notice: (text: string) => void;
    readonly alert: ((text: string) => void) | undefined;
  };
  readonly icon: () => string;
  readonly game: () => GameProfile;
}): Launcher => {
  // The Configure UI's tray actions once wired: the tray goes back to them each time the daemon runs again.
  const ui: { actions: LauncherActions | null } = { actions: null };
  const { host, clock, ports } = deps;
  const started = deps.ready.then(() => {
    const options = deps.options();
    return { options, s: superviseDaemon({ options, ports, clock, host, ui }) };
  });
  const supervised = started.then(({ s }) => s);
  const supervisor = supervised.then(
    (s) => s,
    () => null,
  );
  const running = supervisor.then(async (s) => (s === null ? null : firstRunning(s)));
  const launcher = started.then(
    async ({ options, s }) => {
      const view = await firstRunning(s);
      return view === null
        ? null
        : wireLauncher(view, {
            electron: host.electron,
            login:
              host.login === undefined ? undefined : { build: host.login, notice: host.notice },
            options: { log: options.log },
            restart: s.restart,
            icon: deps.icon(),
            alert: host.alert,
            wait: ports.wait,
            game: deps.game(),
            setActions: (actions) => {
              ui.actions = actions;
              setTrayActions(actions);
            },
          });
    },
    () => null,
  );
  return { supervisor, running, launcher, supervised };
};
