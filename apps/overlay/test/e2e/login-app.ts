// The hidden login window for login-window.e2e.test.ts (S16 AC52 to AC56): bundles login-main.ts, starts it in Electron over the servers of login-servers.ts and hands back the pages' CDP sessions and what main saw. Exports bundleLogin, launchLogin.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PROGRAM_MS, spawnTracked } from '@exile-workbench/config/testing';
import { createClock } from '../../src/adapters/clock.ts';
import { build } from 'esbuild';
import { vi } from 'vitest';
import { connectCdp, pageSocket, parsed, type Cdp } from './cdp-client.ts';
import { electronBinary } from './e2e-support.ts';
import { cleanHome, HOME_PREFIX } from './home-cleanup.ts';
import {
  startLoginServers,
  STUB_HOST,
  type LoginServers,
  type LoginSetup,
} from './login-servers.ts';
import { LoginStateSchema, type Command, type LoginRun, type LoginState } from './login-state.ts';
import { devtoolsFlag } from '../devtools-flag.ts';
import { e2ePaths } from './overlay-app.ts';

const DEVTOOLS = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//u;
/** Shorter than a test, so a wait that fails says what it saw. */
export const POLL = { timeout: PROGRAM_MS.windowStart, interval: 25 } as const;

/** Bundles the entry once per file. */
export const bundleLogin = async (): Promise<string> => {
  const { overlay, out } = e2ePaths();
  const outfile = join(out, 'login-main.cjs');
  await build({
    entryPoints: [join(overlay, 'test', 'e2e', 'login-main.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['electron'],
    outfile,
    logLevel: 'error',
  });
  return outfile;
};

// S16 R57: a live stub proxy knows the site by its name alone; with a dead one the loopback address shows a direct fallback.
const siteOf = (
  { site, proxy }: LoginServers,
  setup: LoginSetup,
): Pick<LoginRun, 'identity'> & { readonly origin: string } => {
  if (proxy === null) {
    return { origin: site.origin };
  }
  const identity = {
    plugin: 'acme',
    id: 'second',
    title: 'second',
    account: setup.ownAccounts[0] ?? '',
  };
  return {
    origin: setup.proxy === 'up' ? `http://${STUB_HOST}` : site.origin,
    identity: { ...identity, proxyPort: proxy.told },
  };
};

const makeHome = (bundle: string, servers: LoginServers, setup: LoginSetup & { hurry: number }) => {
  const { provider, daemon } = servers;
  const home = mkdtempSync(join(tmpdir(), HOME_PREFIX));
  const app = join(home, 'app');
  mkdirSync(app);
  const { origin, ...identity } = siteOf(servers, setup);
  const run: LoginRun = {
    home,
    port: daemon.port,
    hurry: setup.hurry,
    places: {
      site: origin,
      loginUrl: `${origin}/login`,
      siteOrigins: [origin],
      providerOrigins: [provider.origin],
    },
    ...identity,
  };
  writeFileSync(join(home, 'daemon-token'), daemon.token);
  writeFileSync(join(app, 'run.json'), JSON.stringify(run));
  writeFileSync(join(app, 'package.json'), '{"name":"ew-login-e2e","main":"main.cjs"}');
  writeFileSync(join(app, 'main.cjs'), `require(${JSON.stringify(bundle)}).startLoginMain();\n`);
  return { home, app };
};

/** CDP to the page whose address `isIt` takes, once that page is there. */
const pagesOf = (stderr: () => string) => {
  const open = new Set<Cdp>();
  const connect = async (isIt: (url: string) => boolean): Promise<Cdp> => {
    const port = DEVTOOLS.exec(stderr())?.[1];
    if (port === undefined) {
      throw new Error(`no DevTools port yet: ${stderr().slice(-400)}`);
    }
    return connectCdp(await pageSocket(port, isIt));
  };
  return {
    // One attempt: attached, and the page says it is there. The target list names a page before that, and a page that
    // changes its process while a session attaches never answers it: such a session is dropped and the next one asks.
    cdpOf: async (isIt: (url: string) => boolean): Promise<Cdp> =>
      vi.waitFor(async () => {
        const cdp = await connect(isIt);
        const at = await Promise.race([
          cdp.evaluate(`document.readyState === 'complete' ? location.href : ''`),
          createClock()
            .wait(PROGRAM_MS.answer)
            .then(() => 'no answer'),
        ]).catch((e: unknown) => String(e));
        if (typeof at !== 'string' || !isIt(at)) {
          cdp.close();
          throw new Error(
            `the page is not there yet: ${String(at)}, stderr: ${stderr().slice(-400)}`,
          );
        }
        open.add(cdp);
        return cdp;
      }, POLL),
    closeAll: (): void => {
      for (const cdp of open) {
        cdp.close();
      }
    },
  };
};

/** The files under `dir` that hold one of the values, as plain bytes. */
const filesHolding = (dir: string, values: readonly string[]): readonly string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((file) => {
      const bytes = readFileSync(file);
      return values.some((value) => bytes.includes(value));
    });

/** What main left in the home: its state file and its log. */
const homeViews = (home: string, siteHits: readonly string[]) => {
  const state = (): LoginState =>
    parsed(readFileSync(join(home, 'state.json'), 'utf8'), LoginStateSchema, 'login state');
  const namesIn = (dir: string): readonly string[] => (existsSync(dir) ? readdirSync(dir) : []);
  const logs = join(home, 'logs');
  return {
    state,
    /** The first state `isIt` takes. */
    stateWhen: async (isIt: (now: LoginState) => boolean): Promise<LoginState> =>
      vi.waitFor(() => {
        const now = state();
        if (!isIt(now)) {
          throw new Error(`the state: ${JSON.stringify(now)}, the site saw ${siteHits.join(', ')}`);
        }
        return now;
      }, POLL),
    log: (): string =>
      namesIn(logs)
        .map((name) => readFileSync(join(logs, name), 'utf8'))
        .join(''),
    command: (asked: Command): void => {
      writeFileSync(join(home, 'command.tmp'), asked);
      renameSync(join(home, 'command.tmp'), join(home, 'command'));
    },
  };
};

export type LoginAppRun = Pick<
  LoginServers,
  'foreign' | 'provider' | 'site' | 'posts' | 'sessions' | 'proxy'
> &
  Pick<ReturnType<typeof pagesOf>, 'cdpOf'> &
  ReturnType<typeof homeViews> & {
    /** Quits the app as the user does, then names the files of its whole home that hold one of the values. */
    readonly quitAndSearch: (values: readonly string[]) => Promise<readonly string[]>;
    readonly stop: () => Promise<void>;
  };

/** S16 R59: the address bar is a page of its own beside the site's. */
export const onBar = (url: string): boolean => url.startsWith('data:text/html');

/** Types an address in the bar as the user does and presses Go. */
export const typeAddress = async (bar: Cdp, address: string): Promise<void> => {
  await bar.evaluate(
    `document.querySelector('input').value = ${JSON.stringify(address)}; document.querySelector('button').click(); true`,
  );
};

/** Starts the hidden login window. */
export const launchLogin = async (
  bundle: string,
  setup: LoginSetup,
  hurry = 1,
): Promise<LoginAppRun> => {
  const servers = await startLoginServers(setup);
  const { home, app } = makeHome(bundle, servers, { ...setup, hurry });
  const binary = electronBinary(e2ePaths().electronDir, (path) => readFileSync(path, 'utf8'));
  const devtools = await devtoolsFlag();
  const child = spawnTracked(binary, [app, devtools], {
    cwd: tmpdir(),
    stdio: ['ignore', 'ignore', 'pipe'],
    // Tests run side by side: the child check after one of them would end the windows of the others.
    life: 'driver',
  });
  const stderr: string[] = [];
  child.stderr?.on('data', (chunk: Buffer) => stderr.push(chunk.toString('utf8')));
  const exited = new Promise<void>((resolve) => {
    child.once('close', () => {
      resolve();
    });
  });
  const pages = pagesOf(() => stderr.join(''));
  const views = homeViews(home, servers.site.hits);
  return {
    ...servers,
    ...views,
    cdpOf: pages.cdpOf,
    quitAndSearch: async (values) => {
      pages.closeAll();
      views.command('quit');
      await exited;
      return filesHolding(home, values);
    },
    stop: async () => {
      pages.closeAll();
      await cleanHome(home, child, binary);
      await servers.close();
    },
  };
};
