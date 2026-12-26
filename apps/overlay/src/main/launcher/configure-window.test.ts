// @layer unit. S16 R13 to R15, AC16 to AC18: one locked-down Configure window over configureUrl, reused, hidden on close, destroyed on quit; navigation and window.open vetted; openHub opens only hubUrl. Electron faked.
import type electron from 'electron';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  createLauncherUi,
  type LauncherElectron,
  type LauncherWindow,
  type WindowOptions,
} from './configure-window.ts';

// The real module meets the ports: a compile-time check (never when it does not), nothing runs.
type RealMeetsPorts =
  Pick<typeof electron, 'app' | 'BrowserWindow' | 'session' | 'shell'> extends LauncherElectron
    ? true
    : never;

const PORT = 17860;
const HUB_URL = `http://127.0.0.1:${String(PORT)}/hub/`;
const CONFIGURE_URL = `http://127.0.0.1:${String(PORT)}/hub/launcher.html`;
const ICON = 'C:\\repo\\.build\\brand\\icon.ico';

type Prevented = { preventDefault: () => void };
type NavEvent = 'will-navigate' | 'will-redirect';
type OpenHandler = (details: { url: string }) => { action: 'deny' };
type PermissionRequest = (wc: unknown, permission: string, cb: (granted: false) => void) => void;
type PermissionCheck = (wc: unknown, permission: string) => boolean;

/** Runs a listener with an event and answers whether it called preventDefault. */
const prevented = (run: (event: Prevented) => void): boolean => {
  const state = { stopped: false };
  run({
    preventDefault: () => {
      state.stopped = true;
    },
  });
  return state.stopped;
};

const fakeElectron = () => {
  const windows: FakeBrowserWindow[] = [];
  const opened: string[] = [];
  const partitions: string[] = [];
  const quit: { begin: () => void } = { begin: () => undefined };
  const permission: { request: PermissionRequest | null; check: PermissionCheck | null } = {
    request: null,
    check: null,
  };

  class FakeBrowserWindow implements LauncherWindow {
    readonly options: WindowOptions;
    readonly calls: string[] = [];
    private readyListener: (() => void) | null = null;
    private closeListener: ((event: Prevented) => void) | null = null;
    private readonly nav = new Map<NavEvent, (event: Prevented, url: string) => void>();
    private openHandler: OpenHandler | null = null;

    readonly webContents = {
      on: (event: NavEvent, listener: (event: Prevented, url: string) => void): void => {
        this.nav.set(event, listener);
      },
      setWindowOpenHandler: (handler: OpenHandler): void => {
        this.openHandler = handler;
      },
      executeJavaScript: async (code: string): Promise<unknown> => {
        this.calls.push(`run ${code}`);
        return Promise.resolve(true);
      },
    };

    constructor(options: WindowOptions) {
      this.options = options;
      windows.push(this);
    }

    async loadURL(url: string): Promise<void> {
      this.calls.push(`loadURL ${url}`);
      return Promise.resolve();
    }
    show(): void {
      this.calls.push('show');
    }
    focus(): void {
      this.calls.push('focus');
    }
    hide(): void {
      this.calls.push('hide');
    }
    destroy(): void {
      this.calls.push('destroy');
    }
    isDestroyed(): boolean {
      return this.calls.includes('destroy');
    }
    once(_event: 'ready-to-show', listener: () => void): void {
      this.readyListener = listener;
    }
    on(_event: 'close', listener: (event: Prevented) => void): void {
      this.closeListener = listener;
    }

    ready(): void {
      this.readyListener?.();
    }
    close(): boolean {
      return prevented((event) => this.closeListener?.(event));
    }
    navigate(event: NavEvent, url: string): boolean {
      return prevented((e) => this.nav.get(event)?.(e, url));
    }
    open(url: string): { action: 'deny' } | undefined {
      return this.openHandler?.({ url });
    }
  }

  const fake: LauncherElectron = {
    app: {
      once: (_event, listener) => {
        quit.begin = listener;
      },
    },
    BrowserWindow: FakeBrowserWindow,
    session: {
      fromPartition: (partition) => {
        partitions.push(partition);
        return {
          setPermissionRequestHandler: (handler) => {
            permission.request = handler;
          },
          setPermissionCheckHandler: (handler) => {
            permission.check = handler;
          },
        };
      },
    },
    shell: {
      openExternal: async (url) => {
        opened.push(url);
        return Promise.resolve();
      },
    },
  };
  return { fake, windows, opened, partitions, permission, quit };
};

const uiOver = (
  world: ReturnType<typeof fakeElectron>,
  login: () => void = () => undefined,
): ReturnType<typeof createLauncherUi> =>
  createLauncherUi({
    electron: world.fake,
    urls: { hubUrl: HUB_URL, configureUrl: CONFIGURE_URL },
    log: () => undefined,
    icon: ICON,
    login,
  });

describe('configure window', () => {
  it('one window with the R13 options and partition, shown at ready-to-show, loaded with configureUrl, reused, hidden on close, destroyed on quit', () => {
    expectTypeOf<RealMeetsPorts>().toEqualTypeOf<true>();
    const world = fakeElectron();
    const ui = uiOver(world);

    ui.configure();
    const win = world.windows[0];
    expect(win?.options).toEqual({
      width: 960,
      height: 720,
      title: 'Exile Workbench - Configure',
      icon: ICON,
      show: false,
      webPreferences: {
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        partition: 'ew-launcher',
      },
    });
    expect(world.partitions).toEqual(['ew-launcher']);
    expect(win?.calls).toEqual([`loadURL ${CONFIGURE_URL}`]);
    win?.ready();
    expect(win?.calls).toEqual([`loadURL ${CONFIGURE_URL}`, 'show', 'focus']);

    ui.configure();
    expect(world.windows).toHaveLength(1);
    expect(win?.calls.slice(3)).toEqual(['show', 'focus']);

    expect(win?.close()).toBe(true);
    expect(win?.calls.at(-1)).toBe('hide');

    ui.destroy();
    expect(win?.calls.at(-1)).toBe('destroy');
    // Once the app quits, close is no longer turned into a hide.
    expect(win?.close()).toBe(false);
  });
});

describe('configure window and the quit', () => {
  it("lets the app's quit close it: a hide would cancel the quit, and the tray's Quit would do nothing", () => {
    const world = fakeElectron();
    uiOver(world).configure();
    const win = world.windows[0];
    expect(win?.close()).toBe(true);

    // Electron's app.quit(): before-quit, then every window's close, one prevented close ends the quit.
    world.quit.begin();

    expect(win?.close()).toBe(false);
  });
});

describe('configure window attack', () => {
  it('navigation to a foreign site, the Hub and file is prevented, a foreign window.open is denied with no openExternal, a /hub/ open hands openExternal exactly hubUrl and denies, and media and notifications are refused by both handlers', () => {
    const world = fakeElectron();
    uiOver(world).configure();
    const win = world.windows[0];
    expect(win).toBeDefined();
    const navigations = ['http://evil.example/', HUB_URL, 'file:///C:/'];
    expect(navigations.map((url) => win?.navigate('will-navigate', url))).toEqual([
      true,
      true,
      true,
    ]);
    expect(navigations.map((url) => win?.navigate('will-redirect', url))).toEqual([
      true,
      true,
      true,
    ]);
    expect(win?.navigate('will-navigate', `${CONFIGURE_URL}#trade`)).toBe(false);

    expect(win?.open('http://evil.example/')).toEqual({ action: 'deny' });
    expect(world.opened).toEqual([]);
    expect(win?.open(`${HUB_URL}?x=javascript:alert(1)`)).toEqual({ action: 'deny' });
    expect(world.opened).toEqual([HUB_URL]);

    const answers: boolean[] = [];
    for (const name of ['media', 'notifications']) {
      world.permission.request?.(null, name, (ok) => answers.push(ok));
      answers.push(world.permission.check?.(null, name) ?? true);
    }
    expect(answers).toEqual([false, false, false, false]);
  });
});

describe('login door (S16 R50, R54)', () => {
  it("the page's own door address opens the login window once and denies, another origin's does not, and a saved session runs one constant event on the open page only", () => {
    const world = fakeElectron();
    const opens: string[] = [];
    const ui = uiOver(world, () => opens.push('login'));
    ui.sessionSaved();
    expect(world.windows).toEqual([]);

    ui.configure();
    const win = world.windows[0];
    expect(win?.open('http://evil.example/hub/session-login')).toEqual({ action: 'deny' });
    expect(opens).toEqual([]);
    expect(win?.open(`http://127.0.0.1:${String(PORT)}/hub/session-login`)).toEqual({
      action: 'deny',
    });
    expect(opens).toEqual(['login']);
    expect(world.opened).toEqual([]);

    ui.sessionSaved();
    expect(win?.calls.filter((call) => call.startsWith('run '))).toEqual([
      "run window.dispatchEvent(new Event('ew-session-saved')); true",
    ]);
  });
});

describe('open hub', () => {
  it('openHub calls openExternal once with hubUrl', () => {
    const world = fakeElectron();
    uiOver(world).openHub();
    expect(world.opened).toEqual([HUB_URL]);
    expect(world.windows).toEqual([]);
  });
});
