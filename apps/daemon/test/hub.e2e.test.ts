// @layer e2e. The Hub as a real process (S14 AC12, AC21, AC30, AC32): the bundle the vitest global setup builds serves /hub/screens matching SCREENS, closes the bus with 1001 on stop, renders the shell in a headless browser, ships a Hub build R2 accepts, keeps the classes plugin pages may rely on (R29), and lays out with one scroll, a full-width panel and the header and nav in view (R21, R27, S15b R19, S15c R24).
// eslint-disable-next-line no-restricted-imports -- the test reads the built dist/hub, the SCREENS source text and its own temp data folders
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadScaledMs,
  LOOPBACK_TIMEOUT_MS,
  loopbackFetch,
  slotPerTest,
  testDaemonDist,
} from '@exile-workbench/config/testing';
import { HubScreensAnswerSchema } from '@exile-workbench/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ready, spawnBundleDaemon, type Daemon } from './spawned-daemon.ts';
import { WebSocket } from 'ws';
import { checkScreens } from '../hub/src/screens-check.ts';
import { createClock } from '../src/adapters/clock.ts';
import { openHubBrowser, seenIn, type HubBrowser } from './hub-browser.ts';

const DIST = testDaemonDist();
const SCREENS_TS = fileURLToPath(new URL('../hub/src/screens.ts', import.meta.url));
// HS2's line form `^\s*'<id>': () => import(`, matched on each line with its indent trimmed.
const SCREEN_LINE = /^'([a-z][a-z0-9-]*)': \(\) => import\(/u;
const PLACEHOLDER = '<meta name="ew-token" content="">';
const R2_EXTENSIONS = ['.js', '.css', '.woff2', '.svg', '.png'] as const;
const TEST_TIMEOUT_MS = loadScaledMs(60_000);
// S14 AC21's 1500 ms, the healthy path with no request in flight; S7 R8's closer bounds are the enforced ceiling
// past it (src/compose-stop.test.ts). This assert is the spec's bound at factor 1
// (outside the gate) and a hang guard under the gate's load factor. The hub's own 1000 ms socket bound
// is asserted unscaled in src/modules/hub/bus-route.test.ts, AC21 with a 400 ms store close in src/compose-hub.test.ts.
const STOP_BOUND_MS = loadScaledMs(1500);
const LIVE_MS = 10_000;
const SIZES = [
  { width: 2560, height: 1440 },
  { width: 1920, height: 1080 },
] as const;
// The checkpoint reads the screenshots here after the run (the plan's AC30 checkpoint): kept, overwritten per run.
const SHOTS = join(tmpdir(), 'ew-hub-render');

const tokenOf = async (dataDir: string): Promise<string> =>
  readFile(join(dataDir, 'daemon-token'), 'ascii');

const call = async (
  port: number,
  request: { readonly method: 'GET' | 'POST'; readonly path: string; readonly token: string },
): Promise<{ readonly status: number; readonly body: unknown }> => {
  const response = await loopbackFetch(port, request.path, {
    signal: AbortSignal.timeout(LOOPBACK_TIMEOUT_MS),
    method: request.method,
    headers: { 'x-apt-token': request.token },
  });
  const body: unknown = await response.json();
  return { status: response.status, body };
};

const screenIds = async (): Promise<readonly string[]> =>
  (await readFile(SCREENS_TS, 'utf8'))
    .split('\n')
    .map((line) => SCREEN_LINE.exec(line.trimStart())?.[1])
    .filter((id) => id !== undefined);

type Opened = {
  readonly socket: WebSocket;
  readonly closed: Promise<{ code: number; reason: string }>;
};

// An authenticated bus socket: the auth frame first, then the hello.
const openBus = async (port: number, token: string): Promise<Opened> => {
  const socket = new WebSocket(`ws://127.0.0.1:${String(port)}/bus`);
  const closed = new Promise<{ code: number; reason: string }>((resolve) => {
    socket.once('close', (code: number, reason: Buffer) => {
      resolve({ code, reason: reason.toString('utf8') });
    });
  });
  const hello = new Promise<string>((resolve, reject) => {
    socket.once('message', (data: Buffer) => {
      resolve(data.toString('utf8'));
    });
    socket.once('error', reject);
  });
  await new Promise<void>((resolve, reject) => {
    socket.once('open', () => {
      resolve();
    });
    socket.once('error', reject);
  });
  socket.send(JSON.stringify({ type: 'auth', token }));
  expect(await hello).toMatch(/"type":"hello"/u);
  return { socket, closed };
};

// The smallest space between the contents of two neighbour cells of the page's first table, null before it has rows.
const CELL_GAP = `(() => { const rows = [...document.querySelectorAll('table tr')]; if (rows.length < 2) return null; const box = (cell) => { const range = document.createRange(); range.selectNodeContents(cell); return range.getBoundingClientRect(); }; return Math.min(...rows.flatMap((row) => { const boxes = [...row.cells].map(box).filter((b) => b.width > 0); return boxes.slice(1).map((b, i) => b.left - boxes[i].right); })); })()`;
const CHIP = `(() => { const chip = [...document.querySelectorAll('header *')].find((e) => e.children.length === 0 && /^(live|reconnecting)$/.test((e.textContent ?? '').trim())); return chip === undefined ? null : chip.textContent.trim(); })()`;

// The promise to plugin pages that apps/daemon/hub/src/styles.css keeps: a class leaves this list only once no plugin page can use it.
const PLUGIN_PAGE_CLASSES = [
  'grid-cols-[16rem_minmax(0,1fr)]',
  'grid-cols-2',
  'xl:grid-cols-4',
  'gap-y-2',
  'm-4',
  'min-h-0',
  'max-h-[70vh]',
  'overscroll-contain',
  'disabled:opacity-50',
] as const;

const selectorOf = (name: string): string =>
  '.' + name.replaceAll(/[^a-zA-Z0-9_-]/gu, String.raw`\$&`);

// Forty sales in one league: the ledger is longer than a low window.
const SALES_STUB = `(() => {
  const real = window.fetch;
  const rows = Array.from({ length: 40 }, (_, i) => ({ listingId: 'l' + i, soldAt: Date.now() - i * 60000, price: { amount: 2, currency: 'divine' }, chaosValue: 400, rates: { divine: 200, exalted: 0.5 }, item: { typeLine: 'Ring ' + i }, stamped: false, ask: null }));
  window.fetch = async (url, init) => {
    const path = String(url instanceof Request ? url.url : url);
    if (path.includes('/sales?')) return Response.json({ ok: true, league: 'Standard', rows, next: null });
    const answer = await real(url, init);
    if (!path.endsWith('/status')) return answer;
    const status = await answer.json();
    return Response.json({ ...status, config: { ...status.config, poe2League: 'Standard' } });
  };
})()`;

type At = { readonly hash: string; readonly width: number; readonly height: number };

// One priced line, with no other block, over the daemon's other answers.
const ECONOMY_STUB = `(() => {
  const real = window.fetch;
  const row = { category: 'Currency', name: 'Orb', variant: null, chaos: 400, last7Pct: null, series: [], thin: false };
  const body = { ok: true, league: 'Standard', state: 'ready', pass: { id: 1, ts: 1, downloadedMs: 1 }, divineChaos: 200, exaltedChaos: 0.5, categories: [{ category: 'Currency', lines: 1, thin: 0 }], matched: 1, rows: [row] };
  window.fetch = (url, init) => String(url).includes('economy/lines') ? Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })) : real(url, init);
})()`;

// Kept at this level for the built Hub served by the built daemon, and its layout.
describe('hub', () => {
  const folders: string[] = [];
  const daemons: Daemon[] = [];
  const started = async (): Promise<{ daemon: Daemon; port: number; token: string }> => {
    const dataDir = await mkdtemp(join(tmpdir(), 'ew-hub-e2e-'));
    folders.push(dataDir);
    const daemon = spawnBundleDaemon(dataDir);
    daemons.push(daemon);
    const port = await ready(daemon);
    return { daemon, port, token: await tokenOf(dataDir) };
  };
  /** The one daemon every page is read from: the stop test has its own. */
  const shared = { port: 0, token: '' };
  beforeAll(async () => {
    const { port, token } = await started();
    Object.assign(shared, { port, token });
  }, TEST_TIMEOUT_MS);
  afterAll(async () => {
    for (const daemon of daemons.splice(0)) {
      if (daemon.child.exitCode === null) {
        daemon.child.kill();
        await daemon.exited;
      }
    }
    await Promise.all(
      folders.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })),
    );
  });

  describe('hub e2e', () => {
    it(
      "the started daemon's /hub/screens ids pass checkScreens against the keys of SCREENS",
      async () => {
        const { port, token } = shared;
        const answer = await call(port, { method: 'GET', path: '/hub/screens', token });
        expect(answer.status).toBe(200);
        const registered = HubScreensAnswerSchema.parse(answer.body).screens.map((s) => s.id);
        expect(checkScreens(registered, await screenIds())).toEqual({ ok: true, value: undefined });
      },
      TEST_TIMEOUT_MS,
    );

    it(
      'an open socket gets 1001 daemon stopping on POST /shutdown and the process exits 0 within 1500 ms',
      async () => {
        const { daemon, port, token } = await started();
        const bus = await openBus(port, token);
        const clock = createClock();
        const sent = clock.monoMs();
        const stop = await call(port, { method: 'POST', path: '/shutdown', token });
        expect(stop.status).toBe(200);
        expect(await bus.closed).toEqual({ code: 1001, reason: 'daemon stopping' });
        expect(await daemon.exited).toBe(0);
        expect(clock.monoMs() - sent).toBeLessThan(STOP_BOUND_MS);
      },
      TEST_TIMEOUT_MS,
    );
  });

  // The concurrent tests take their own expect: vitest counts the assertions of the shared one for the test that started last.
  describe.concurrent('hub render', () => {
    slotPerTest();
    it(
      'at 2560x1440 and 1920x1080 the console holds no error, the header is 48 px, the nav 200 px, the chip reads live',
      async ({ expect: own, skip }) => {
        const { port } = shared;
        await mkdir(SHOTS, { recursive: true });
        for (const size of SIZES) {
          const browser = await openHubBrowser({
            url: `http://127.0.0.1:${String(port)}/hub/`,
            ...size,
          });
          if (browser.kind === 'no-browser') {
            // AC30: no browser on the machine is 'did not run', a skip naming the paths searched, never a pass
            skip(`did not run: no Chromium-family browser at ${browser.searched.join(', ')}`);
            return;
          }
          try {
            await seenIn(browser, { expression: CHIP, timeout: LIVE_MS }, (chip) => {
              expect(chip).toBe('live');
            });
            expect((await browser.box('header'))?.height).toBe(48);
            expect((await browser.box('nav'))?.width).toBe(200);
            await browser.screenshot(
              join(SHOTS, `hub-${String(size.width)}x${String(size.height)}.png`),
            );
            own(browser.consoleErrors()).toEqual([]);
          } finally {
            await browser.close();
          }
        }
      },
      TEST_TIMEOUT_MS,
    );
  });

  describe.concurrent('hub jobs table', () => {
    slotPerTest();
    it(
      'at 1024x768 no two neighbour cells of the Jobs table touch: their contents stand at least 8 px apart',
      async ({ expect: own }) => {
        const { port } = shared;
        const browser = await openHubBrowser({
          url: `http://127.0.0.1:${String(port)}/hub/#/run/jobs?game=poe1`,
          width: 1024,
          height: 768,
        });
        if (browser.kind === 'no-browser') {
          throw new Error(
            `did not run: no Chromium-family browser at ${browser.searched.join(', ')}`,
          );
        }
        try {
          await seenIn(browser, { expression: CELL_GAP, timeout: LIVE_MS }, (gap) => {
            expect(gap).toBeTypeOf('number');
          });
          await mkdir(SHOTS, { recursive: true });
          await browser.screenshot(join(SHOTS, 'hub-jobs-1024x768.png'));
          own(await browser.evaluate(CELL_GAP)).toBeGreaterThanOrEqual(8);
        } finally {
          await browser.close();
        }
      },
      TEST_TIMEOUT_MS,
    );
  });

  describe('hub bundle', () => {
    it('dist/hub/index.html holds the placeholder once, every src and href starts with /hub/assets/, and dist/hub/assets holds only R2 extensions', async () => {
      const html = await readFile(join(DIST, 'hub', 'index.html'), 'utf8');
      expect(html.split(PLACEHOLDER)).toHaveLength(2);
      const links = [...html.matchAll(/\b(?:src|href)="([^"]*)"/gu)].map((match) => match[1]);
      expect(links.length).toBeGreaterThan(0);
      expect(links.filter((link) => link?.startsWith('/hub/assets/') !== true)).toEqual([]);
      const assets = await readdir(join(DIST, 'hub', 'assets'));
      expect(assets.length).toBeGreaterThan(0);
      const allowed: readonly string[] = R2_EXTENSIONS;
      expect(assets.filter((name) => !allowed.includes(extname(name)))).toEqual([]);
    });
  });

  describe.concurrent('hub layout', () => {
    slotPerTest();
    // The page at `at` once its screen shows `text`, read by `look`.
    const seen = async <T>(
      at: At & { readonly text: string; readonly beforeLoad?: string },
      look: (browser: HubBrowser) => Promise<T>,
    ): Promise<T> => {
      const { port } = shared;
      const browser = await openHubBrowser({
        url: `http://127.0.0.1:${String(port)}/hub/${at.hash}`,
        width: at.width,
        height: at.height,
        beforeLoad: at.beforeLoad ?? '',
      });
      if (browser.kind === 'no-browser') {
        throw new Error(
          `did not run: no Chromium-family browser at ${browser.searched.join(', ')}`,
        );
      }
      try {
        await seenIn(
          browser,
          {
            expression: 'document.querySelector("section section")?.innerText ?? ""',
            timeout: LIVE_MS,
          },
          (text) => {
            expect(String(text)).toContain(at.text);
          },
        );
        return await look(browser);
      } finally {
        await browser.close();
      }
    };

    it('the built stylesheet holds every class plugin pages may rely on', async ({
      expect: own,
    }) => {
      const assets = join(DIST, 'hub', 'assets');
      const sheets = (await readdir(assets)).filter((name) => name.endsWith('.css'));
      const texts = await Promise.all(
        sheets.map(async (name) => readFile(join(assets, name), 'utf8')),
      );
      const css = texts.join('\n');
      own(PLUGIN_PAGE_CLASSES.filter((name) => !css.includes(selectorOf(name)))).toEqual([]);
    });

    it("a plugin screen's code ships with the shell: a chunk of its own could not load while the daemon is down", async ({
      expect: own,
    }) => {
      const names = await readdir(join(DIST, 'hub', 'assets'));
      const chunkOf = (screen: string) => names.filter((name) => name.startsWith(`${screen}-`));
      own(chunkOf('EconomyScreen').length).toBeGreaterThan(0);
      own(chunkOf('PluginScreen')).toEqual([]);
    });

    it(
      'with no category list the Economy panel takes the whole width',
      async ({ expect: own }) => {
        const width = await seen(
          { hash: '#/market/economy?game=poe2', width: 1366, height: 768, text: 'Economy' },
          async (browser) => (await browser.box('section section'))?.width,
        );
        // The window less the 200 px nav and the page's 16 px on each side.
        own(width).toBeGreaterThan(1100);
      },
      TEST_TIMEOUT_MS,
    );

    it(
      'at the foot of a long page the header and the nav are where they were',
      async ({ expect: own }) => {
        const at = await seen(
          { hash: '#/run/status?game=poe2', width: 1366, height: 600, text: 'Daemon' },
          async (browser) => {
            await seenIn(
              browser,
              {
                expression:
                  '(window.scrollTo(0, document.documentElement.scrollHeight), window.scrollY > 200)',
                timeout: LIVE_MS,
              },
              (isDown) => {
                own(isDown).toBe(true);
              },
            );
            return [(await browser.box('header'))?.y, (await browser.box('nav'))?.y];
          },
        );
        own(at).toEqual([0, 48]);
      },
      TEST_TIMEOUT_MS,
    );

    it(
      'at 1024 x 640 the nav shows every built-in PoE1 screen with no scroll of its own',
      async ({ expect: own }) => {
        const nav = await seen(
          { hash: '#/run/about?game=poe1', width: 1024, height: 640, text: 'Exile Workbench' },
          async (browser) =>
            browser.evaluate(
              "[document.querySelectorAll('nav a').length > 10, document.querySelector('nav').scrollHeight - document.querySelector('nav').clientHeight]",
            ),
        );
        own(nav).toEqual([true, 0]);
      },
      TEST_TIMEOUT_MS,
    );

    it(
      'at 1024 x 640 a refused price says why and takes no width from the track',
      async ({ expect: own }) => {
        const widths = await seen(
          {
            hash: '#/market/economy?game=poe2',
            width: 1024,
            height: 640,
            text: 'lines loaded',
            beforeLoad: ECONOMY_STUB,
          },
          async (browser) => {
            const track = "document.querySelector('.touch-none').getBoundingClientRect().width";
            const before = await browser.evaluate(track);
            await browser.evaluate(
              "(() => { const f = document.querySelector('input[aria-label$=\"minimum, typed\"]'); f.value = 'abc'; f.dispatchEvent(new Event('input', { bubbles: true })); f.dispatchEvent(new FocusEvent('blur')); return null; })()",
            );
            await seenIn(
              browser,
              { expression: 'document.body.innerText', timeout: LIVE_MS },
              (text) => {
                own(String(text)).toContain('type a number');
              },
            );
            return [before, await browser.evaluate(track)];
          },
        );
        own(widths[0]).toBeGreaterThan(60);
        own(widths[1]).toBe(widths[0]);
      },
      TEST_TIMEOUT_MS,
    );

    it(
      'Sales at 1024 x 640 scrolls its ledger and not the page beside it',
      async ({ expect: own }) => {
        const page = await seen(
          {
            hash: '#/sell/sales?game=poe2&window=All',
            width: 1024,
            height: 640,
            text: '40 sales',
            beforeLoad: SALES_STUB,
          },
          async (browser) =>
            browser.evaluate(
              '[document.documentElement.scrollHeight, document.documentElement.scrollWidth]',
            ),
        );
        own(page).toEqual([640, 1024]);
      },
      TEST_TIMEOUT_MS,
    );
  });
});
