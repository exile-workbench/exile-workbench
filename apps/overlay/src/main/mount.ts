// The composition root of the overlay main (S6 R10, R12, R25-R28, S24 R3, R21-R23): the one thing APT main calls (patch apt/0001). It sets the shared user-data folder before APT's lock, takes the game profile once the lock is held, then on ready starts the old-overlay check, the daemon launcher, presence and the `/ew/*` routes.
import { join } from 'node:path';
import type { Result } from '@exile-workbench/contracts';
import electron, { type App, type MessageBoxOptions } from 'electron';
import { WebSocket } from 'ws';
import { createClock, type Clock } from '../adapters/clock.ts';
import { createDaemonBus, type DaemonBus, type WsLike } from './daemon-client/bus.ts';
import { timerTable } from './daemon-client/bus-timers.ts';
import type { DaemonClient } from './daemon-client/client.ts';
import { attachEwRoutes, type EwDaemon, type EwServer } from './ew-routes.ts';
import { logItemText, type EventPipe } from './item-text-log.ts';
import type { LauncherElectron } from './launcher/configure-window.ts';
import { daemonDoor } from './launcher/daemon-door.ts';
import type { LaunchOptions, LaunchPorts } from './launcher/launcher.ts';
import { dataDirOf, USER_DATA_FOLDER } from './folders.ts';
import { installPaths } from './install-paths.ts';
import { checkNodePin, pinnedSpawner } from './node-pin.ts';
import { createSpawner, processPorts } from './launcher/spawn.ts';
import type { DaemonView } from './launcher/supervisor-state.ts';
import type { Supervisor } from './launcher/supervisor.ts';
import { createTradeLogin } from './launcher/login-window.ts';
import { startLauncher, type LoginOffer, type Wired } from './launcher/wire-launcher.ts';
import { setTrayNotice } from './launcher/tray-actions.ts';
import { failureOf } from './error-text.ts';
import { createFileAppender, createMainLog } from './log.ts';
import { guardOldOverlay, type OldOverlayOutcome } from './old-overlay.ts';
import { readText } from './read-text.ts';
import { isScreenReaderOn } from './screen-switch.ts';
import { startPresence, type Presence } from './presence.ts';
import { startPriceProgress } from './price-progress.ts';
import {
  autoSwitchStarter,
  createAutoSwitchSlot,
  type AutoSwitchSlot,
  type AutoSwitchTarget,
} from './game-choice/auto-switch.ts';
import {
  createLineSink,
  takeProfile,
  type LineSink,
  type StartPorts,
} from './game-choice/start-choice.ts';
import { systemStartPorts } from './game-choice/start-ports.ts';
import type { Attached } from './game-choice/retitle.ts';
import { withoutTakenKey } from '../poe2-panel/quick/screen-key.ts';
import {
  createScreenPrice,
  type ScreenHost,
  type ScreenPipe,
  type ScreenPrice,
} from './screen-price.ts';
import { buildHostConfig, currentProfile, hostAttach, type HostConfig } from './host-config.ts';
import { overlayRevision } from './overlay-build.ts';

/** The game window's attach and detach (electron-overlay-window's `OverlayController.events`). */
type WindowEvents = {
  readonly on: (event: 'attach' | 'detach', listener: () => void) => unknown;
};

/** What APT main hands over. Each getter is read only after `ready`, when APT has built the object. */
type EwHandles = {
  readonly server: () => EwServer;
  readonly windowEvents: () => WindowEvents;
  /** APT main's event pipe, whose item-text events the main log records (F3b). */
  readonly events: () => ScreenPipe;
};

/** Electron's app, the part the mount needs. A test passes a fake. */
type EwHost = {
  readonly app: Pick<
    App,
    'getPath' | 'setPath' | 'whenReady' | 'getAppPath' | 'exit' | 'relaunch' | 'quit'
  >;
  readonly showNotice: (text: string) => void;
  /** S16 R28, A5: a desktop notification that takes no focus; absent = none. */
  readonly alert?: (text: string) => void;
  /** S16 R13 to R15: the Electron members the Configure window and Open Hub use. */
  readonly electron: LauncherElectron;
  /** S16 R51: the trade site's login window; absent = none is offered. */
  readonly login?: LoginOffer['build'];
  /** S24: the start's ports; absent = the real windows, process list, file system and arguments. */
  readonly start?: StartPorts;
  /** The auto-switch's hold, a test's recorder; absent = a new one. */
  readonly autoSwitchSlot?: AutoSwitchSlot;
};

type EwMount = {
  /**
   * S24 R3, R21, R23: called by apt/0001 only once APT's single-instance lock is held. Takes the profile (the flag, the
   * running game, the last choice), writes the choice, fixes the profile and, under poe1, moves userData to its folder.
   */
  readonly afterLock: () => void;
  /** APT main's quit hook: stops presence and the daemon this overlay uses, started or reused (R25). */
  readonly quit: () => Promise<void>;
  /** The daemon client once the launcher settled, for the `/proxy/` hook of apt/0002 (Task 19). */
  readonly daemon: () => Promise<EwDaemon>;
  /**
   * The old-overlay check (R28), waited for: apt/0003 hands APT's Shortcuts its shortcuts and stash scroll only on `hotkeys`.
   * A start that threw answers its error, never a rejection, so the rest of the host config still applies.
   */
  readonly hotkeyCheck: () => Promise<Result<OldOverlayOutcome, string>>;
  /**
   * apt/0003's host config: buildHostConfig with the chosen game's full window title from the start's window list, so a
   * release that suffixes the title (PoE2 1.0) is still attached to; the first config's title is what the host attached
   * to (S24 R19b), read by the auto-switch's same-game restart.
   */
  readonly hostConfig: (
    aptConfig: Readonly<Record<string, unknown>>,
    dirs: { readonly documents: string },
  ) => HostConfig;
  /** apt/0003: the screen price over APT's game window and uiohook (S39 R1-R4), told of every copy key's press. */
  readonly screenPrice: (host: ScreenHost) => ScreenPrice;
};

/** The notice dialog's options: Electron titles a box with the app name (`awakened-poe-trade`) unless given one. */
export const noticeBox = (text: string): MessageBoxOptions => ({
  type: 'warning',
  title: 'Exile Workbench',
  message: text,
});

const electronHost = (): EwHost => ({
  app: electron.app,
  electron,
  login: (deps) => createTradeLogin(electron, deps),
  showNotice: (text) => {
    electron.dialog.showMessageBox(noticeBox(text)).then(
      () => undefined,
      () => undefined,
    );
  },
  alert: (text) => {
    if (electron.Notification.isSupported()) {
      const note = new electron.Notification({ title: 'Exile Workbench', body: text });
      note.show();
    }
  },
});

/** Adapter: a `ws` client socket as the bus's WsLike; `ws` sends no Origin header unless told. */
const wsSocket = (url: string): WsLike => {
  const ws = new WebSocket(url);
  return {
    send: (text) => {
      ws.send(text);
    },
    close: () => {
      ws.close();
    },
    on: (event, listener) => ws.on(event, listener),
  };
};

export type ProgressWiring = {
  readonly events: EventPipe;
  readonly log: (line: string) => void;
  readonly clock: Pick<Clock, 'after'>;
  readonly random: () => number;
  readonly socket: (url: string) => WsLike;
  /** S48 R43: main's other listeners of the same bus, told once it is made. */
  readonly onBus?: (bus: DaemonBus) => void;
};

/**
 * S21 R16, R17: once the launcher reports the daemon running, main's one bus subscription opens with the client's own
 * token cache and the relay broadcasts its hellos and price.progress frames; the returned function stops both (main's quit).
 */
export const wireProgress = (
  client: Pick<DaemonClient, 'tokens' | 'busUrl'>,
  wiring: ProgressWiring,
): (() => void) => {
  const bus = createDaemonBus({
    url: () => client.busUrl,
    tokens: client.tokens,
    random: wiring.random,
    ...timerTable(wiring.clock),
    log: wiring.log,
    socket: wiring.socket,
  });
  const stopRelay = startPriceProgress({ bus, events: wiring.events, log: wiring.log });
  wiring.onBus?.(bus);
  bus.start();
  return () => {
    stopRelay();
    bus.stop();
  };
};

type Started = {
  readonly oldOverlay: Promise<OldOverlayOutcome>;
  /** S16 R26-R31: the daemon's supervisor once the old-overlay check is done, null when the start failed before it. */
  readonly supervisor: Promise<Supervisor | null>;
  readonly presence: Promise<Presence | null>;
  readonly progress: Promise<(() => void) | null>;
  readonly launcher: Promise<Wired | null>;
  readonly daemon: () => Promise<EwDaemon>;
  readonly logDrained: () => Promise<void>;
  /** Starts the auto-switch over the tray's switch; answers its stop. */
  readonly autoSwitch: (target: AutoSwitchTarget) => () => void;
};

// The install's paths, logged once, as the launch and the restart read them.
const launchOptionsOf = (app: EwHost['app'], log: (line: string) => void): LaunchOptions => {
  const paths = installPaths(app.getAppPath());
  log(
    `paths: root ${paths.root}${paths.found ? '' : ' (no pnpm-workspace.yaml above the app, guessed)'}, node ${paths.nodeExe}, daemon ${paths.bundle}, overlay build ${overlayRevision()}`,
  );
  return {
    dataDir: dataDirOf(app),
    nodeExe: paths.nodeExe,
    bundle: paths.bundle,
    revision: overlayRevision(),
    log,
    readText,
  };
};

// R25, S7 R11: a spawn of a branded node copy not made from the pinned node fails with the reason, never runs stale.
const nodePinOf =
  (app: EwHost['app']): (() => Result<string, string>) =>
  () => {
    const paths = installPaths(app.getAppPath());
    return checkNodePin({ pinFile: paths.nodePin, stampFile: paths.nodeStamp, readText });
  };

// What starts only once the launcher reports the daemon running: presence (S1 R21) and the bus progress (S21 R16).
const afterRunning = (
  launch: Promise<Extract<DaemonView, { kind: 'running' }> | null>,
  wiring: {
    readonly handles: EwHandles;
    readonly clock: Clock;
    readonly log: (line: string) => void;
    /** S48 R40, R43: the identities' sign-in hears the bus once the launcher wired it. */
    readonly launcher: Promise<Wired | null>;
  },
): Pick<Started, 'presence' | 'progress'> => {
  const { handles, clock, log, launcher } = wiring;
  const presence = launch.then((settled) =>
    settled !== null
      ? startPresence({
          watcher: {
            onAttach: (listener) => handles.windowEvents().on('attach', listener),
            onDetach: (listener) => handles.windowEvents().on('detach', listener),
          },
          client: settled.client,
          nowMs: clock.nowMs,
          every: clock.every,
          log,
          game: currentProfile(),
        })
      : null,
  );
  const progress = launch.then((settled) =>
    settled !== null
      ? wireProgress(settled.client, {
          events: handles.events(),
          log,
          clock,
          random: clock.random,
          socket: wsSocket,
          onBus: (bus) => {
            launcher.then(
              (wired) => wired?.signIn?.listen(bus),
              () => undefined,
            );
          },
        })
      : null,
  );
  return { presence, progress };
};

/** The `/ew/` routes' deps: the daemon, the log and (S48 R14) Electron's shell for a plugin's `https:` open. */
export const ewRouteDeps = (parts: {
  readonly daemon: () => Promise<EwDaemon>;
  readonly log: (line: string) => void;
  readonly electron: Pick<LauncherElectron, 'shell'>;
}): Parameters<typeof attachEwRoutes>[1] => ({
  daemon: parts.daemon,
  log: parts.log,
  openExternal: async (url) => parts.electron.shell.openExternal(url),
});

const autoSwitchOf = (parts: {
  readonly routes: ReturnType<typeof attachEwRoutes>;
  readonly clock: Clock;
  readonly windows: StartPorts['windows'];
  readonly log: (line: string) => void;
}): Started['autoSwitch'] =>
  autoSwitchStarter({
    asking: parts.routes.asking,
    answered: parts.routes.answered,
    focused: () => electron.BrowserWindow.getFocusedWindow() !== null,
    every: parts.clock.every,
    nowMs: parts.clock.nowMs,
    windows: parts.windows,
    log: parts.log,
  });

const start = (
  handles: EwHandles,
  host: EwHost,
  { ports: startPorts, sink }: { readonly ports: StartPorts; readonly sink: LineSink },
): Started => {
  const clock = createClock();
  const appender = createFileAppender();
  const log = createMainLog({
    dir: join(host.app.getPath('userData'), 'logs'),
    nowMs: clock.nowMs,
    append: appender.append,
  });
  sink.attach(log);
  const oldOverlay = guardOldOverlay({
    tasklist: startPorts.processes,
    // APT's Shortcuts registers the hotkeys itself, from the config apt/0003 hands it: `hotkeyCheck` gates that.
    registerHotkeys: () => undefined,
    showNotice: host.showNotice,
    log,
  });
  // R12: a tray press before the launch settles shows its notice through the host.
  setTrayNotice(host.showNotice);
  const ports: LaunchPorts = {
    spawn: pinnedSpawner(createSpawner(), nodePinOf(host.app)),
    wait: clock.wait,
    now: clock.monoMs,
    ...processPorts,
  };
  const { supervised, supervisor, running, launcher } = startLauncher({
    ready: oldOverlay,
    options: () => launchOptionsOf(host.app, log),
    ports,
    clock,
    host: {
      electron: host.electron,
      login: host.login,
      notice: host.showNotice,
      alert: host.alert,
    },
    icon: () => installPaths(host.app.getAppPath()).icon,
    game: currentProfile,
  });
  const daemon = async (): Promise<EwDaemon> => daemonDoor(await supervised, clock.monoMs)();
  const routes = attachEwRoutes(
    handles.server(),
    ewRouteDeps({ daemon, log, electron: host.electron }),
  );
  logItemText(handles.events(), log);
  return {
    oldOverlay,
    supervisor,
    ...afterRunning(running, { handles, clock, log, launcher }),
    launcher,
    daemon,
    logDrained: appender.drained,
    autoSwitch: autoSwitchOf({ routes, clock, windows: startPorts.windows, log }),
  };
};

/** S39 R1: a key the player gave another action stays that action's, and ours is not registered. */
const withFreeScreenKey = (
  aptConfig: Readonly<Record<string, unknown>>,
  log: (line: string) => void,
): Readonly<Record<string, unknown>> => {
  const { shortcuts } = aptConfig;
  const free = withoutTakenKey(Array.isArray(shortcuts) ? shortcuts : []);
  if (free.taken === null) {
    return aptConfig;
  }
  log(`ew: the screen price key ${free.taken} is another action's, it is not registered`);
  return { ...aptConfig, shortcuts: free.shortcuts };
};

const screenPriceOf =
  (
    handles: EwHandles,
    app: EwHost['app'],
    ports: Pick<Parameters<typeof createScreenPrice>[0], 'daemon' | 'log'>,
  ) =>
  (host: ScreenHost): ScreenPrice =>
    createScreenPrice({
      ...ports,
      pipe: handles.events(),
      isOn: () => isScreenReaderOn(readText(join(dataDirOf(app), 'settings.json'))),
      host,
      // Physical pixels, as the window host gives the game's bounds and the program its boxes.
      cursor: () => electron.screen.dipToScreenPoint(electron.screen.getCursorScreenPoint()),
      game: currentProfile,
      clock: createClock(),
    });

/**
 * Called first in APT's main.ts: the shared user-data folder is set now, before APT's lock and `ready` (R12, S24 R3).
 * The game choice waits for `afterLock`; everything else starts on `ready`.
 */
export const mountEw = (handles: EwHandles, host: EwHost = electronHost()): EwMount => {
  host.app.setPath('userData', join(host.app.getPath('appData'), USER_DATA_FOLDER));
  const sink = createLineSink();
  const ports = host.start ?? systemStartPorts();
  const chosen: {
    gameSwitch: NonNullable<ReturnType<typeof takeProfile>>['gameSwitch'] | null;
    windowTitle: string | null;
    attached: Attached | null;
  } = { gameSwitch: null, windowTitle: null, attached: null };
  const slot = host.autoSwitchSlot ?? createAutoSwitchSlot();
  const started = host.app.whenReady().then(() => start(handles, host, { ports, sink }));
  const daemon = async (): Promise<EwDaemon> => (await started).daemon();
  // Settled once, now: it also takes the rejection of a start that threw, so none goes unhandled.
  const hotkeyCheck = started
    .then(async (s) => s.oldOverlay)
    .then(
      (outcome): Result<OldOverlayOutcome, string> => ({ ok: true, value: outcome }),
      failureOf<OldOverlayOutcome>,
    );
  return {
    afterLock: () => {
      const taken = takeProfile({
        host,
        ports,
        dataDir: dataDirOf(host.app),
        sink,
        quitting: slot.quitting,
      });
      chosen.gameSwitch = taken?.gameSwitch ?? null;
      chosen.windowTitle = taken?.windowTitle ?? null;
      slot.startAfter(
        started,
        taken === null
          ? null
          : { ...taken, gameSwitch: { ...taken.gameSwitch, attached: () => chosen.attached } },
      );
    },
    quit: async () => {
      // Review W1: first and synchronous: no auto-switch, no question's switch after the quit began.
      slot.quit();
      const { supervisor, presence, progress, launcher, logDrained } = await started;
      const launched = await supervisor;
      // S16 R29: no restart, no watch once the quit began, whether or not the daemon is stopped.
      launched?.detach();
      // The Configure window goes first: a close at quit is not turned into a hide.
      (await launcher)?.ui?.destroy();
      (await presence)?.stop();
      (await progress)?.();
      const launcherQuit =
        launched === null ? async (): Promise<void> => Promise.resolve() : launched.quit;
      // S24 R22: a switch leaves the daemon running for the relaunched instance, which stops it at its own quit.
      await (chosen.gameSwitch === null
        ? launcherQuit()
        : chosen.gameSwitch.daemonQuit(launcherQuit));
      await logDrained();
    },
    daemon,
    hotkeyCheck: async () => hotkeyCheck,
    hostConfig: (aptConfig, dirs) => {
      // GameWindow.attach takes the first config's title only: later configs never re-attach.
      chosen.attached ??= hostAttach(aptConfig, chosen.windowTitle);
      return buildHostConfig(withFreeScreenKey(aptConfig, sink.write), dirs, chosen.windowTitle);
    },
    screenPrice: screenPriceOf(handles, host.app, { daemon, log: sink.write }),
  };
};
