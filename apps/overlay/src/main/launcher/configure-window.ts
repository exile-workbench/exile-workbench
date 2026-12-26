// createLauncherUi (S16 R13 to R15): the one Configure window over the daemon's /hub/launcher.html, and the Hub opener. Adapter over Electron: every Electron call goes through the ports below, which the real module meets (configure-window.test.ts checks it at compile time).
import { SESSION_LOGIN_PATH, SESSION_SAVED_EVENT } from '@exile-workbench/contracts/session-login';
import { messageOf } from '../error-text.ts';

type Prevented = { readonly preventDefault: () => void };

/** R13: the window's options, a subset of Electron's BrowserWindowConstructorOptions. */
export type WindowOptions = {
  readonly width: number;
  readonly height: number;
  readonly title: string;
  /** The brand .ico: the window and its taskbar button. */
  readonly icon: string;
  readonly show: boolean;
  readonly webPreferences: {
    readonly contextIsolation: boolean;
    readonly sandbox: boolean;
    readonly nodeIntegration: boolean;
    readonly webSecurity: boolean;
    readonly partition: string;
  };
};

/** The BrowserWindow members the launcher uses. */
export type LauncherWindow = {
  readonly loadURL: (url: string) => Promise<void>;
  readonly show: () => void;
  readonly focus: () => void;
  readonly hide: () => void;
  readonly destroy: () => void;
  readonly isDestroyed: () => boolean;
  readonly once: (event: 'ready-to-show', listener: () => void) => void;
  readonly on: (event: 'close', listener: (event: Prevented) => void) => void;
  readonly webContents: {
    // Two signatures, as Electron declares one overload per event: a union event matches none of them.
    readonly on: {
      (event: 'will-navigate', listener: (event: Prevented, url: string) => void): void;
      // eslint-disable-next-line @typescript-eslint/unified-signatures -- a union signature matches none of Electron's per-event overloads (RealMeetsPorts turns never)
      (event: 'will-redirect', listener: (event: Prevented, url: string) => void): void;
    };
    readonly setWindowOpenHandler: (
      handler: (details: { url: string }) => { action: 'deny' },
    ) => void;
    readonly executeJavaScript: (code: string) => Promise<unknown>;
  };
};

type LauncherSession = {
  // R13: every permission is refused, so the callback only ever receives false.
  readonly setPermissionRequestHandler: (
    handler: (webContents: unknown, permission: string, callback: (granted: false) => void) => void,
  ) => void;
  readonly setPermissionCheckHandler: (
    handler: (webContents: unknown, permission: string) => boolean,
  ) => void;
};

/** The Electron members the launcher uses: `app`, `BrowserWindow`, `session`, `shell`. */
export type LauncherElectron = {
  readonly app: { readonly once: (event: 'before-quit', listener: () => void) => void };
  // eslint-disable-next-line @typescript-eslint/naming-convention -- Electron's own export name, which the real module meets
  readonly BrowserWindow: new (options: WindowOptions) => LauncherWindow;
  readonly session: { readonly fromPartition: (partition: string) => LauncherSession };
  readonly shell: { readonly openExternal: (url: string) => Promise<void> };
};

type LauncherDeps = {
  readonly electron: LauncherElectron;
  readonly urls: { readonly hubUrl: string; readonly configureUrl: string };
  readonly log: (line: string) => void;
  readonly icon: string;
  /** R50: opens the trade site's login window; absent = the page's door opens nothing. */
  readonly login?: () => void;
};

type LauncherUi = {
  /** R13: shows the one Configure window, built on the first call. */
  readonly configure: () => void;
  /** R15: the Hub in the default browser. */
  readonly openHub: () => void;
  /** R54: tells an open Configure page that a session was saved; the event carries nothing. */
  readonly sessionSaved: () => void;
  /** The app's quit: the window is destroyed, a later close is not turned into a hide. */
  readonly destroy: () => void;
};

type UiState = { window: LauncherWindow | null; quitting: boolean };

/** R13: no `persist:` prefix, so the session lives in memory only. */
const PARTITION = 'ew-launcher';

const WINDOW_OPTIONS = {
  width: 960,
  height: 720,
  title: 'Exile Workbench - Configure',
  show: false,
  webPreferences: {
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    webSecurity: true,
    partition: PARTITION,
  },
} as const satisfies Omit<WindowOptions, 'icon'>;

/** R54: run on our own page, a constant text. */
const SAVED_CODE = `window.dispatchEvent(new Event('${SESSION_SAVED_EVENT}')); true`;

const urlOf = (raw: string): URL | null => (URL.canParse(raw) ? new URL(raw) : null);

/** Same origin and path as `target`; the query and the hash are not compared. */
const samePage = (raw: string, target: URL): boolean => {
  const url = urlOf(raw);
  return url !== null && url.origin === target.origin && url.pathname === target.pathname;
};

// R14: the window shows the Configure page and nothing else; a Hub link goes to the default browser as the constant.
const lockDown = (window: LauncherWindow, deps: LauncherDeps, openHub: () => void): void => {
  const configurePage = new URL(deps.urls.configureUrl);
  const hub = new URL(deps.urls.hubUrl);
  const loginDoor = new URL(SESSION_LOGIN_PATH, hub);
  const guard = (event: Prevented, url: string): void => {
    if (!samePage(url, configurePage)) {
      event.preventDefault();
    }
  };
  window.webContents.on('will-navigate', guard);
  window.webContents.on('will-redirect', guard);
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (samePage(url, hub)) {
      openHub();
    } else if (samePage(url, loginDoor)) {
      deps.login?.();
    }
    return { action: 'deny' };
  });
};

const buildWindow = (deps: LauncherDeps, state: UiState, openHub: () => void): LauncherWindow => {
  const session = deps.electron.session.fromPartition(PARTITION);
  session.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  session.setPermissionCheckHandler(() => false);
  const window = new deps.electron.BrowserWindow({ ...WINDOW_OPTIONS, icon: deps.icon });
  lockDown(window, deps, openHub);
  window.once('ready-to-show', () => {
    window.show();
    window.focus();
  });
  window.on('close', (event) => {
    if (!state.quitting) {
      event.preventDefault();
      window.hide();
    }
  });
  window.loadURL(deps.urls.configureUrl).catch((error: unknown) => {
    deps.log(`launcher: the Configure page did not load: ${messageOf(error)}`);
  });
  return window;
};

export const createLauncherUi = (deps: LauncherDeps): LauncherUi => {
  const state: UiState = { window: null, quitting: false };
  // The quit closes every window before will-quit, and a close turned into a hide would cancel it (S6 R25).
  deps.electron.app.once('before-quit', () => {
    state.quitting = true;
  });
  // R15, R14: only the constant goes to openExternal, never a URL the page asked for.
  const openHub = (): void => {
    deps.electron.shell.openExternal(deps.urls.hubUrl).catch((error: unknown) => {
      deps.log(`launcher: open hub failed: ${messageOf(error)}`);
    });
  };
  return {
    configure: () => {
      const open = state.window;
      if (open === null || open.isDestroyed()) {
        state.window = buildWindow(deps, state, openHub);
        return;
      }
      open.show();
      open.focus();
    },
    openHub,
    sessionSaved: () => {
      if (state.window !== null && !state.window.isDestroyed()) {
        state.window.webContents.executeJavaScript(SAVED_CODE).catch((error: unknown) => {
          deps.log(`launcher: the Configure page missed the saved session: ${messageOf(error)}`);
        });
      }
    },
    destroy: () => {
      state.quitting = true;
      if (state.window !== null && !state.window.isDestroyed()) {
        state.window.destroy();
      }
      state.window = null;
    },
  };
};
