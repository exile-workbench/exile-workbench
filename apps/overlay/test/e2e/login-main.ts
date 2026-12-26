// The login window's e2e entry (S16 R50 to R56): an Electron main that opens createTradeLogin on a stub site, in the product's own partition, with the real daemon client and main log, keeps every window hidden, writes what it saw to a state file and takes the test's commands from a file. Bundled and started by login-app.ts; test code only. Exports startLoginMain.
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import electron from 'electron';
import { createClock } from '../../src/adapters/clock.ts';
import { createDaemonClient } from '../../src/main/daemon-client/client.ts';
import {
  recheckThrough,
  saveThrough,
  signInPartition,
} from '../../src/main/launcher/identity-sign-in.ts';
import { HOME_PARTITION } from '../../src/main/launcher/login-places.ts';
import { createTradeLogin, type TradeLogin } from '../../src/main/launcher/login-window.ts';
import { createFileAppender, createMainLog } from '../../src/main/log.ts';
import { readText } from '../../src/main/read-text.ts';
import { parsed } from './cdp-client.ts';
import {
  CommandSchema,
  LoginRunSchema,
  PowersSchema,
  type Command,
  type LoginRun,
  type LoginState,
} from './login-state.ts';

const STATE_MS = 50;

/** What main saw, counted by name. */
const createSeen = () => {
  const counts = { saved: 0, shown: 0, visible: 0, devtools: 0 };
  const notices: string[] = [];
  const downloads: LoginState['downloads'] = [];
  /** The devtools command's control window, kept out of the state's windows. */
  const probe: { window: Electron.BrowserWindow | null } = { window: null };
  return {
    control: (): Electron.BrowserWindow | null => probe.window,
    controlled: (window: Electron.BrowserWindow): void => {
      probe.window = window;
    },
    count: (what: keyof typeof counts): void => {
      counts[what] += 1;
    },
    notice: (text: string): void => {
      notices.push(text);
    },
    download: (name: string, refused: 'refused' | 'let through'): void => {
      downloads.push({ name, refused: refused === 'refused' });
    },
    now: () => ({ ...counts, notices, downloads }),
  };
};
type Seen = ReturnType<typeof createSeen>;

/** Nothing reaches the desktop: a show or a focus is counted and not done. */
const keepHidden = (seen: Seen): void => {
  const { app, BrowserWindow } = electron;
  for (const name of ['show', 'showInactive', 'focus', 'moveTop', 'restore'] as const) {
    BrowserWindow.prototype[name] = () => {
      seen.count('shown');
    };
  }
  app.on('browser-window-created', (_event, window) => {
    window.on('show', () => {
      seen.count('visible');
      window.hide();
    });
  });
};

/** A page that did not load is told on stderr, where the test reads it into its own failure. */
const tellFailedLoads = (): void => {
  electron.app.on('web-contents-created', (_event, contents) => {
    contents.on('did-fail-load', (...[, code, name, url]) => {
      process.stderr.write(`login e2e: ${url} did not load: ${name} (${String(code)})\n`);
    });
  });
};

/** Runs after the product's own handler: a download it let through is recorded and ended here, with no save dialog. */
const watchDownloads = (seen: Seen, partition: string): void => {
  electron.session.fromPartition(partition).on('will-download', (event, item) => {
    seen.download(item.getFilename(), event.defaultPrevented ? 'refused' : 'let through');
    event.preventDefault();
  });
};

// Electron's own answer, undeclared in its types: what the page really runs with, not what was asked for.
const powersOf = (contents: Electron.WebContents) => {
  const read: unknown = Reflect.get(contents, 'getLastWebPreferences');
  const powers: unknown = typeof read === 'function' ? Reflect.apply(read, contents, []) : null;
  return PowersSchema.parse(powers);
};

const stateNow = async (seen: Seen, partition: string): Promise<LoginState> => {
  const cookies = await electron.session.fromPartition(partition).cookies.get({});
  const home = await electron.session.fromPartition(HOME_PARTITION).cookies.get({});
  const windows = electron.BrowserWindow.getAllWindows()
    .filter((window) => window !== seen.control())
    .map((window) => ({
      url: window.webContents.getURL(),
      title: window.getTitle(),
      powers: powersOf(window.webContents),
      devToolsOpen: window.webContents.isDevToolsOpened(),
    }));
  const devtoolsControl = seen.control()?.webContents.isDevToolsOpened() ?? false;
  return {
    ...seen.now(),
    windows,
    devtoolsControl,
    cookies: cookies.length,
    homeCookies: home.length,
  };
};

const run = (command: Command, login: TradeLogin, seen: Seen): void => {
  switch (command) {
    case 'open':
      login.open();
      return;
    case 'close':
      electron.BrowserWindow.getAllWindows()[0]?.close();
      return;
    case 'quit':
      login.destroy();
      electron.app.quit();
      return;
    case 'devtools':
      // What Ctrl+Shift+I and the menu's item ask for, asked straight; docked, so the hidden window keeps them hidden.
      // The control is a plain hidden window whose devtools do open: the identity's staying shut then means something.
      seen.controlled(new electron.BrowserWindow({ show: false }));
      for (const window of electron.BrowserWindow.getAllWindows()) {
        window.webContents.openDevTools({ mode: 'bottom', activate: false });
      }
      seen.count('devtools');
  }
};

const fail = (error: unknown): void => {
  process.stderr.write(`login e2e: ${String(error)}\n`);
  electron.app.exit(3);
};

const serveTest = (
  home: string,
  seen: Seen,
  held: { login: TradeLogin; partition: string },
): void => {
  const { login, partition } = held;
  const state = join(home, 'state.json');
  const command = join(home, 'command');
  createClock().every(STATE_MS, () => {
    if (existsSync(command)) {
      const asked = CommandSchema.parse(readFileSync(command, 'utf8'));
      rmSync(command);
      run(asked, login, seen);
    }
    stateNow(seen, partition).then((now) => {
      writeFileSync(`${state}.tmp`, JSON.stringify(now));
      renameSync(`${state}.tmp`, state);
    }, fail);
  });
};

const openLogin = (config: LoginRun, seen: Seen): void => {
  const clock = createClock();
  const log = createMainLog({
    dir: join(config.home, 'logs'),
    nowMs: clock.nowMs,
    append: createFileAppender().append,
  });
  const client = createDaemonClient({ dataDir: config.home, port: config.port, log, readText });
  const { identity } = config;
  // S16 R57: the product's own partition and save of an identity, its proxy the stub's.
  const partition = identity === undefined ? HOME_PARTITION : signInPartition(identity);
  const login = createTradeLogin(electron, {
    places: config.places,
    partition,
    ...(identity === undefined
      ? {}
      : {
          identity: {
            ...identity,
            save: saveThrough(client.plugin, identity),
            recheck: recheckThrough(client.plugin, identity),
          },
        }),
    icon: '',
    client,
    wait: async (ms) => clock.wait(ms / config.hurry),
    log,
    notice: seen.notice,
    saved: () => {
      seen.count('saved');
    },
  });
  login.open();
  watchDownloads(seen, partition);
  serveTest(config.home, seen, { login, partition });
};

/** Called by the app's main.cjs, before Electron is ready. */
export const startLoginMain = (): void => {
  const { app } = electron;
  const file = join(app.getAppPath(), 'run.json');
  const config = parsed(readFileSync(file, 'utf8'), LoginRunSchema, 'run.json');
  const seen = createSeen();
  keepHidden(seen);
  tellFailedLoads();
  app.on('window-all-closed', () => undefined);
  app.setPath('userData', join(config.home, 'user-data'));
  app.setPath('downloads', join(config.home, 'downloads'));
  app
    .whenReady()
    .then(() => {
      openLogin(config, seen);
    })
    .catch(fail);
};
