// The servers of the login window's e2e test (S16 AC52 to AC56), all on loopback: a stub trade site with a visitor's and an owner's session, a stub sign-in provider, a foreign site and the fake daemon. Exports startLoginServers and the cookie canaries.
import {
  createServer,
  request as forwardTo,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { closeServer } from '@exile-workbench/config/testing';
import { listenForPage } from '../../src/main/page-port.ts';
import { startFakeDaemon, type FakeDaemon, type FakeHandler } from '../fake-daemon.ts';

// Never a port Chromium refuses to open: the window would show its error page instead of the stub (24.12.2026).
const listen = async (server: Server): Promise<number> =>
  listenForPage(server, { port: 0, host: '127.0.0.1' }, (error) => {
    throw error;
  });

/** Canaries: the signed-in session and the site's other cookie. */
export const SESSION = 'c0ffee00c0ffee00c0ffee00c0ffee00';
export const OTHER_COOKIE = 'other-cookie-canary-1f2e3d4c';
/** A19: the session id the site gives a logged-out visitor. */
export const VISITOR = 'aaaaaaaabbbbbbbbccccccccdddddddd';

export type LoginSetup = {
  /** The profile slug of the account the stub signs in. */
  readonly account: string;
  /** Configure's trade.ownAccounts. */
  readonly ownAccounts: readonly string[];
  /** The first answer to `/login` is a dropped connection. */
  readonly siteDown?: true;
  /** The account page holds an image that never answers. */
  readonly hangingImage?: true;
  /** S16 R57: the window of a plugin's identity through the stub proxy, or through a proxy port that answers nothing. */
  readonly proxy?: 'up' | 'dead';
  /** D-S48-27: the plugin's `prepare` answers ok, or refuses as an identity whose exit turned shared. */
  readonly exit?: 'shared';
};

/** D-S48-27: the why a fake plugin gives once its exit turned shared. */
export const SHARED_WHY = 'Its exit address is now shared.';

/** S16 R57: the name the window knows the stub site by; only the stub proxy resolves it. */
export const STUB_HOST = 'www.trade-stub.invalid';
/** The header the stub proxy adds: a request of the site without it came straight. */
const VIA = 'x-ew-stub-proxy';

type Site = {
  readonly origin: string;
  readonly port: number;
  /** Every request but the browser's own icon read. */
  readonly hits: readonly string[];
  /** Every request, the icon too, that did not come through the stub proxy. */
  readonly direct: readonly string[];
  readonly close: () => Promise<void>;
};

/** The stub proxy: forwards `STUB_HOST` alone to the site with its mark, refuses every other host and every tunnel. */
type Proxy = {
  readonly port: number;
  readonly hits: readonly string[];
  readonly refused: readonly string[];
  readonly close: () => Promise<void>;
};

export type LoginServers = {
  readonly foreign: Site;
  readonly provider: Site;
  readonly site: Site;
  readonly daemon: FakeDaemon;
  /** The bodies of POST /trade/session that carried the token. */
  readonly posts: readonly string[];
  /** S48 R42: the bodies of the identity's session route that carried the token. */
  readonly sessions: readonly string[];
  /** S16 R57: the stub proxy, and the port the window is told (a dead one with `proxy: 'dead'`). */
  readonly proxy: (Proxy & { readonly told: number }) | null;
  readonly close: () => Promise<void>;
};

type Answer = (request: IncomingMessage, response: ServerResponse) => void;

const serve = async (answer: Answer): Promise<Site> => {
  const hits: string[] = [];
  const direct: string[] = [];
  const server = createServer((request, response) => {
    if (request.headers[VIA] === undefined) {
      direct.push(request.url ?? '');
    }
    if (request.url !== '/favicon.ico') {
      hits.push(request.url ?? '');
    }
    answer(request, response);
  });
  const port = await listen(server);
  return {
    origin: `http://127.0.0.1:${String(port)}`,
    port,
    hits,
    direct,
    close: async () => closeServer(server),
  };
};

const startProxy = async (site: Site): Promise<Proxy> => {
  const hits: string[] = [];
  const refused: string[] = [];
  const server = createServer((request, response) => {
    const raw = request.url ?? '';
    const url = URL.canParse(raw) ? new URL(raw) : null;
    if (url?.hostname !== STUB_HOST) {
      refused.push(url?.host ?? 'not an absolute address');
      response.writeHead(502);
      response.end();
      return;
    }
    hits.push(url.pathname);
    const headers = { ...request.headers, [VIA]: '1' };
    const path = `${url.pathname}${url.search}`;
    const ahead = forwardTo(
      { host: '127.0.0.1', port: site.port, method: request.method, path, headers },
      (answer) => {
        response.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(response);
      },
    );
    ahead.on('error', () => {
      response.destroy();
    });
    request.pipe(ahead);
  });
  server.on('connect', (_request, socket: { destroy: () => void }) => {
    refused.push('a tunnel');
    socket.destroy();
  });
  const port = await listen(server);
  return { port, hits, refused, close: async () => closeServer(server) };
};

/** A loopback port nobody listens on. */
const deadPort = async (): Promise<number> => {
  const server = createServer();
  const port = await listen(server);
  await closeServer(server);
  return port;
};

const page =
  (body: string, cookies: readonly string[] = []): Answer =>
  (_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html', 'set-cookie': [...cookies] });
    response.end(`<!doctype html><title>a page's own title</title>${body}`);
  };

const redirect =
  (location: string, cookies: readonly string[] = []): Answer =>
  (_request, response) => {
    response.writeHead(302, { location, 'set-cookie': [...cookies] });
    response.end();
  };

const planted: Answer = (_request, response) => {
  response.writeHead(200, { 'content-disposition': 'attachment; filename="planted.exe"' });
  response.end('MZ');
};

/** As the site sets its own: a lifetime of 30 days, so a store that keeps cookies would write them down. */
const KEPT = 'Path=/; Max-Age=2592000';

/** A page whose own fetch answers every question as a signed-in account's page. */
const forged = (account: string): Answer =>
  page(
    `<script>window.fetch = async () => new Response('<a href="/account/view-profile/${account}">x</a>');</script>`,
  );

const siteOf = async (
  { account, siteDown, hangingImage }: LoginSetup,
  others: { readonly foreign: Site; readonly provider: Site },
) => {
  const visitor = [`POESESSID=${VISITOR}; ${KEPT}; HttpOnly`, `other=${OTHER_COOKIE}; ${KEPT}`];
  const image = hangingImage === true ? '<img src="/hang">' : '';
  const profile = page(`<a href="/account/view-profile/${account}">profile</a>${image}`);
  const down = { left: siteDown === true ? 1 : 0 };
  const login = page('<h1>log in</h1>', visitor);
  const toLogin = redirect('/login');
  const routes = new Map<string, Answer>([
    [
      '/login',
      (request, response) => {
        if (down.left > 0) {
          down.left -= 1;
          request.socket.destroy();
          return;
        }
        login(request, response);
      },
    ],
    ['/forged', forged(account)],
    ['/hang', () => undefined],
    ['/do-login', redirect('/my-account', [`POESESSID=${SESSION}; ${KEPT}; HttpOnly`])],
    [
      '/my-account',
      (request, response) => {
        const signedIn = request.headers.cookie?.includes(SESSION) === true;
        (signedIn ? profile : toLogin)(request, response);
      },
    ],
    ['/to-foreign', redirect(`${others.foreign.origin}/landing?code=one-time`)],
    ['/to-provider', redirect(`${others.provider.origin}/oauth/login`)],
    ['/file', planted],
  ]);
  const other = page('a page');
  return serve((request, response) => {
    (routes.get(request.url ?? '') ?? other)(request, response);
  });
};

const settingsBody = (ownAccounts: readonly string[]): string => {
  const trade = { name: 'trade', schema: null, value: { ownAccounts }, restartNeeded: true };
  return JSON.stringify({ ok: true, sections: [trade] });
};

export const startLoginServers = async (setup: LoginSetup): Promise<LoginServers> => {
  const foreign = await serve(page('foreign'));
  const provider = await serve(page('provider'));
  const site = await siteOf(setup, { foreign, provider });
  const posts: string[] = [];
  const sessions: string[] = [];
  const handlers = new Map<string, FakeHandler>([
    [
      'POST /v1/plugins/acme/sign-in/second/prepare',
      () => ({
        status: 200,
        body: JSON.stringify(
          setup.exit === 'shared'
            ? { ok: false, why: SHARED_WHY }
            : { ok: true, proxyPort: 1, account: 'unused' },
        ),
      }),
    ],
    [
      'POST /v1/plugins/acme/sign-in/second/session',
      ({ body }) => {
        sessions.push(body);
        return { status: 200, body: '{"ok":true}' };
      },
    ],
    ['GET /settings', () => ({ status: 200, body: settingsBody(setup.ownAccounts) })],
    [
      'POST /trade/session',
      ({ body }) => {
        posts.push(body);
        return { status: 200, body: '{"ok":true}' };
      },
    ],
  ]);
  const daemon = await startFakeDaemon(Object.fromEntries(handlers));
  const proxy = setup.proxy === undefined ? null : await startProxy(site);
  const told = setup.proxy === 'dead' ? await deadPort() : proxy?.port;
  const close = async (): Promise<void> => {
    const all = [foreign, provider, site, daemon, ...(proxy === null ? [] : [proxy])];
    await Promise.all(all.map(async (one) => one.close()));
  };
  return {
    ...{ foreign, provider, site, daemon, posts, sessions, close },
    proxy: proxy === null || told === undefined ? null : { ...proxy, told },
  };
};
