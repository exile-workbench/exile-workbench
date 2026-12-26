// createTradeLogin (S16 R51 to R55): the one window on the trade site's login page, in a partition of its own, locked to login-places.ts, its arrivals handed to login-check.ts. Adapter over Electron (BrowserWindow, session).
import type * as Electron from 'electron';
import type { DaemonClient } from '../daemon-client/client.ts';
import { addAddressBar } from './login-bar.ts';
import { createLoginCheck, PASTE_INSTEAD, type IdentityOwner } from './login-check.ts';
import {
  hostOf,
  isLogin,
  isPastLogin,
  mayPopUp,
  mayShow,
  type LoginPlaces,
} from './login-places.ts';

const SESSION_COOKIE = 'POESESSID';
const TITLE = 'Exile Workbench - log in to the trade site';
/** The page's own scripts run in world 0: the question runs in another, where they cannot answer for the site. */
const ASK_WORLD = 1701;
const LOAD_ERROR = /^ERR_[A-Z0-9_]{1,60}$/u;

/** R51: every page of the window and its pop-ups. No preload, so no page gets a door into the overlay. */
const LOCKED = {
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  webSecurity: true,
  spellcheck: false,
} as const satisfies Electron.WebPreferences;

/** The Electron members the window uses. */
type LoginElectron = Pick<typeof Electron, 'BrowserWindow' | 'WebContentsView' | 'session'>;

export type TradeLogin = {
  /** Shows the window, built on the first call after a close. */
  readonly open: () => void;
  /** R58: whether its window is there. */
  readonly shown: () => boolean;
  /** The app's quit. */
  readonly destroy: () => void;
};

export type TradeLoginDeps = {
  readonly places: LoginPlaces;
  /** Where this identity's site session lives, emptied when the window ends; never `persist:`, which writes its cookies to a file. */
  readonly partition: string;
  readonly icon: string;
  readonly client: Pick<DaemonClient, 'settings' | 'saveSession'>;
  readonly wait: (ms: number) => Promise<void>;
  readonly log: (line: string) => void;
  readonly notice: (text: string) => void;
  /** Runs once the daemon stored the session, after the window is gone. */
  readonly saved: () => void;
  /**
   * S16 R57: a plugin's identity: every request of the window through `127.0.0.1:<proxyPort>`, never direct, the account
   * it must name and the plugin's save. Absent = home's window (R51).
   */
  readonly identity?: IdentityOwner & {
    readonly proxyPort: number;
    readonly title: string;
    /** D-S48-27: the plugin's check asked again, null while it holds, else why the window closes. */
    readonly recheck: () => Promise<string | null>;
  };
};

/** R57: every scheme through the one proxy, no `direct://` entry, loopback not bypassed, so a dead proxy is a failed load. */
const proxyOf = (port: number): Electron.ProxyConfig => ({
  mode: 'fixed_servers',
  proxyRules: `127.0.0.1:${String(port)}`,
  proxyBypassRules: '<-loopback>',
});

/** S16 R57: an identity's window opens no devtools, by Ctrl+Shift+I or a menu; home's stays as it was. */
const noDevTools = (identity: TradeLoginDeps['identity']): { readonly devTools?: false } =>
  identity === undefined ? {} : { devTools: false };

/** S16 R57: an identity's window and pop-ups have no menu, so no menu item opens devtools. */
const bare = (window: Electron.BrowserWindow, tools: { readonly devTools?: false }): void => {
  if (tools.devTools === false) {
    window.removeMenu();
  }
};

type Navigation = Electron.Event<{ readonly url: string; readonly isMainFrame: boolean }>;

type Lock = {
  readonly places: LoginPlaces;
  readonly icon: string;
  /** The window's title, an identity's included; its pop-ups carry it too. */
  readonly title: string;
  readonly refused: (url: string) => void;
  /** R57: WebRTC only through the proxy. */
  readonly proxied: boolean;
  /** A pop-up is named this window's session, never left to a default. */
  readonly session: Electron.Session;
  /** An identity's pop-ups open no devtools either. */
  readonly tools: { readonly devTools?: false };
};

/** Electron's message quotes the address: only Chromium's code is read. */
const codeOf = (error: unknown): string => {
  const code: unknown =
    typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : undefined;
  return typeof code === 'string' && LOAD_ERROR.test(code) ? code : 'failed';
};

type Speaker = {
  readonly say: (text: string) => void;
  /** A new try: the same words are news again. */
  readonly forget: () => void;
};

/** The same words are not shown twice in a row within one try (R55). */
const createSpeaker = (notice: (text: string) => void): Speaker => {
  const last = { text: '' };
  return {
    say: (text) => {
      if (text !== last.text) {
        last.text = text;
        notice(text);
      }
    },
    forget: () => {
      last.text = '';
    },
  };
};

/** The title (with its identity) names the host shown, never the page's own title; a pop-up has no address bar. */
const nameHost = (window: Electron.BrowserWindow, title: string): void => {
  window.on('page-title-updated', (event) => {
    event.preventDefault();
  });
  window.webContents.on('did-navigate', (_event, url) => {
    window.setTitle(`${title} - ${hostOf(url)}`);
  });
};

const endWith = (opener: Electron.BrowserWindow, popUp: Electron.BrowserWindow): void => {
  opener.once('closed', () => {
    if (!popUp.isDestroyed()) {
      popUp.destroy();
    }
  });
};

/** R52: the top frame stays on the places, a pop-up opens only on a provider and is locked the same way. */
const lockDown = (window: Electron.BrowserWindow, lock: Lock): void => {
  const contents = window.webContents;
  if (lock.proxied) {
    contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  }
  const guard = (event: Navigation): void => {
    if (event.isMainFrame && !mayShow(lock.places, event.url)) {
      event.preventDefault();
      lock.refused(event.url);
    }
  };
  contents.on('will-navigate', guard);
  contents.on('will-redirect', guard);
  // A page's beforeunload handler must not keep a closed window open: preventing this event ignores it.
  contents.on('will-prevent-unload', (event) => {
    event.preventDefault();
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (!mayPopUp(lock.places, url)) {
      lock.refused(url);
      return { action: 'deny' };
    }
    const webPreferences = { ...LOCKED, ...lock.tools, session: lock.session };
    const options = { show: false, title: lock.title, icon: lock.icon, webPreferences };
    return { action: 'allow', overrideBrowserWindowOptions: options };
  });
  contents.on('did-create-window', (popUp) => {
    lockDown(popUp, lock);
    bare(popUp, lock.tools);
    nameHost(popUp, lock.title);
    endWith(window, popUp);
    popUp.once('ready-to-show', () => {
      popUp.show();
    });
  });
};

/** R51: the partition grants nothing and stores no file. */
const harden = (session: Electron.Session): void => {
  session.setPermissionRequestHandler((_contents, _permission, callback) => {
    callback(false);
  });
  session.setPermissionCheckHandler(() => false);
  session.on('will-download', (event) => {
    event.preventDefault();
  });
};

/** R53: the page's own request, so the site answers it as it answers the user's browsing. */
const askCode = (site: string, limitMs: number): string =>
  `fetch(${JSON.stringify(new URL('/my-account', site).href)}, { redirect: 'manual', credentials: 'include', signal: AbortSignal.timeout(${String(limitMs)}) }).then(async (r) => ({ status: r.status, redirected: r.type === 'opaqueredirect', body: r.status === 200 ? await r.text() : '' }))`;

/** D-S48-27: a tunnel that dropped or an exit gone shared since `prepare` closes the window before any check. */
const recheckOf =
  (window: Electron.BrowserWindow, deps: TradeLoginDeps) =>
  (next: () => void): void => {
    const { identity } = deps;
    if (identity === undefined) {
      next();
      return;
    }
    const refuse = (why: string): void => {
      if (!window.isDestroyed()) {
        deps.log('login: the identity check refused, the window closed');
        window.destroy();
        deps.notice(`Sign in: ${identity.title} closed: ${why}`);
      }
    };
    identity.recheck().then(
      (why) => {
        if (why === null) {
          next();
        } else {
          refuse(why);
        }
      },
      () => {
        refuse('the check failed');
      },
    );
  };

/** R53: each arrival past the login page is checked. */
const checkArrivals = (
  window: Electron.BrowserWindow,
  deps: TradeLoginDeps,
  speaker: Speaker,
): void => {
  const { places } = deps;
  const contents = window.webContents;
  const check = createLoginCheck({
    client: deps.client,
    ...(deps.identity === undefined ? {} : { identity: deps.identity }),
    loaded: async () =>
      new Promise((resolve) => {
        if (contents.isLoadingMainFrame()) {
          contents.once('did-stop-loading', resolve);
        } else {
          resolve();
        }
      }),
    stopLoading: () => {
      if (!window.isDestroyed()) {
        contents.stop();
      }
    },
    ask: async (limitMs) => {
      const code = askCode(places.site, limitMs);
      const claim: unknown = await contents.executeJavaScriptInIsolatedWorld(ASK_WORLD, [{ code }]);
      return claim;
    },
    cookie: async () => {
      const found = await contents.session.cookies.get({ url: places.site, name: SESSION_COOKIE });
      return found[0]?.value ?? null;
    },
    wait: deps.wait,
    open: () => !window.isDestroyed(),
    say: speaker.say,
    saved: () => {
      if (!window.isDestroyed()) {
        window.destroy();
      }
      deps.saved();
    },
    log: deps.log,
  });
  const recheckThen = recheckOf(window, deps);
  const arrived = (url: string): void => {
    if (isPastLogin(places, url)) {
      recheckThen(check.arrived);
    } else if (isLogin(places, url)) {
      speaker.forget();
    }
  };
  contents.on('did-navigate', (_event, url) => {
    arrived(url);
  });
  contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
    if (isMainFrame) {
      arrived(url);
    }
  });
};

/** Loads the login page, or an address typed (R59), once `ready` (R57's proxy) settled; a failure is said and kept, so that the next click loads the login page again. */
const createLoader = (
  window: Electron.BrowserWindow,
  { deps, speaker, ready }: { deps: TradeLoginDeps; speaker: Speaker; ready: Promise<void> },
) => {
  const state = { failed: false };
  const instead = deps.identity === undefined ? PASTE_INSTEAD : '';
  const failed = (line: string, words: string): void => {
    state.failed = true;
    deps.log(line);
    speaker.say(`${words} ${instead}`.trim());
  };
  const load = (url: string, what: string): void => {
    state.failed = false;
    ready
      .then(
        async () => window.loadURL(url),
        () => {
          failed(
            'login: the proxy could not be set',
            'The proxy could not be set, so nothing was loaded.',
          );
        },
      )
      .catch((error: unknown) => {
        const code = codeOf(error);
        // Aborted = the next navigation took its place: no failure.
        if (code !== 'ERR_ABORTED' && !window.isDestroyed()) {
          failed(
            `login: the ${what} did not load (${code})`,
            `The trade site's ${what} did not load (${code}).`,
          );
        }
      });
  };
  return {
    login: (): void => {
      load(deps.places.loginUrl, 'login page');
    },
    typed: (url: string): void => {
      load(url, 'page');
    },
    failed: () => state.failed,
  };
};

/** R51: the window's partition is emptied once it closed. */
const emptyOnClose = (
  window: Electron.BrowserWindow,
  session: Electron.Session,
  log: (line: string) => void,
): void => {
  window.once('closed', () => {
    session.clearData().catch(() => {
      log('login: the session of the closed window could not be emptied');
    });
  });
};

/** Says that an address was not opened, by its host alone (R52, R59). */
const refusalOf =
  (deps: TradeLoginDeps, speaker: Speaker) =>
  (url: string): void => {
    const instead = deps.identity === undefined ? ` ${PASTE_INSTEAD}` : '';
    deps.log(`login: refused to open ${hostOf(url)}`);
    speaker.say(
      `The login window opens only the trade site and its sign-in providers, so it did not open ${hostOf(url)}.${instead}`,
    );
  };

type Built = {
  readonly window: Electron.BrowserWindow;
  /** The button's click on a window that is there. */
  readonly again: () => void;
};

const buildWindow = (
  electron: LoginElectron,
  { session, ready }: { session: Electron.Session; ready: Promise<void> },
  deps: TradeLoginDeps,
): Built => {
  const speaker = createSpeaker(deps.notice);
  const title = deps.identity === undefined ? TITLE : `${TITLE} as ${deps.identity.title}`;
  const tools = noDevTools(deps.identity);
  const window = new electron.BrowserWindow({
    width: 1000,
    height: 800,
    title,
    icon: deps.icon,
    show: false,
    autoHideMenuBar: true,
    webPreferences: { ...LOCKED, ...tools, session },
  });
  bare(window, tools);
  const refused = refusalOf(deps, speaker);
  lockDown(window, {
    places: deps.places,
    icon: deps.icon,
    title,
    tools,
    proxied: deps.identity !== undefined,
    session,
    refused,
  });
  nameHost(window, title);
  checkArrivals(window, deps, speaker);
  emptyOnClose(window, session, deps.log);
  window.once('ready-to-show', () => {
    window.show();
    window.focus();
  });
  const loader = createLoader(window, { deps, speaker, ready });
  addAddressBar(electron, window, {
    webPreferences: { ...LOCKED, devTools: false },
    ...{ places: deps.places, log: deps.log, refused, open: loader.typed, tried: speaker.forget },
  });
  loader.login();
  return {
    window,
    again: () => {
      speaker.forget();
      if (loader.failed()) {
        loader.login();
      }
      window.show();
      window.focus();
    },
  };
};

export const createTradeLogin = (electron: LoginElectron, deps: TradeLoginDeps): TradeLogin => {
  const state: { session: Electron.Session | null; ready: Promise<void>; built: Built | null } = {
    session: null,
    ready: Promise.resolve(),
    built: null,
  };
  const sessionOnce = (): { session: Electron.Session; ready: Promise<void> } => {
    if (state.session === null) {
      state.session = electron.session.fromPartition(deps.partition);
      harden(state.session);
      // R57: nothing loads before the proxy is set; a failed set loads nothing.
      state.ready =
        deps.identity === undefined
          ? Promise.resolve()
          : state.session.setProxy(proxyOf(deps.identity.proxyPort));
    }
    return { session: state.session, ready: state.ready };
  };
  return {
    open: () => {
      if (state.built === null || state.built.window.isDestroyed()) {
        state.built = buildWindow(electron, sessionOnce(), deps);
        return;
      }
      state.built.again();
    },
    shown: () => state.built !== null && !state.built.window.isDestroyed(),
    destroy: () => {
      if (state.built !== null && !state.built.window.isDestroyed()) {
        state.built.window.destroy();
      }
      state.built = null;
    },
  };
};
