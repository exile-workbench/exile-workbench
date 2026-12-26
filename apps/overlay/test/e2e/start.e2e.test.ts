// @layer e2e. S6 AC10: the unpackaged overlay (APT main + EE2 renderer) starts on the fake daemon, the price window opens on ring-rare.txt sent as copy-item's event and the panel draws the ok answer.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseJson } from '@exile-workbench/contracts';
import {
  isRunning,
  loadScaledMs,
  slotPerTest,
  spawnTracked,
  testRunId,
} from '@exile-workbench/config/testing';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  startFakeDaemon,
  type FakeDaemon,
  type FakeHandler,
  type FakeRequest,
} from '../fake-daemon.ts';
import { describeError, electronBinary, loggingFailures } from './e2e-support.ts';
import { cleanHome, endElectron, HOME_PREFIX } from './home-cleanup.ts';
import { buildOverlay, CLEANUP_MS } from './overlay-app.ts';
import { expectStubbedTray } from './scenario-support.ts';
import { devtoolsFlag } from '../devtools-flag.ts';
import { assertHostClipboardUntouched, AuditSchema, hostGuardLines } from './wrapper-main.ts';

type ChildProcess = ReturnType<typeof spawnTracked>;

const repo = fileURLToPath(new URL('../../../../', import.meta.url));
const OVERLAY = join(repo, 'apps', 'overlay');
const MAIN_JS = join(repo, '.build', 'vendor', 'apt', 'main', 'dist', 'main.js');
const ELECTRON_DIR = join(OVERLAY, 'node_modules', 'electron');
const SCREENSHOT = join(repo, '.build', 'e2e', 'ac10-overlay-start.png');
const CAPTURE = 'ew-e2e:capture';
const TRAY_MARK = 'ew-e2e:tray';
const TRAY_FILE = 'tray.json';
const TrayRecord = AuditSchema.pick({ trays: true, realTrayCalls: true, externalOpened: true });
const RING = readFileSync(
  join(repo, 'packages', 'game-data', 'test', 'fixtures', 'poe2', 'tfx', 'ring-rare.txt'),
  'utf8',
);
const DEVTOOLS = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//u;
const BUILD_MS = 600_000;
// A wait bound (vi.waitFor's timeout on a real Electron start), not a spec ceiling: scaled with the gate's load.
const START_MS = loadScaledMs(60_000);
const TEST_MS = loadScaledMs(120_000);
// One run in five after an electron reinstall saw the DevTools socket connect throw an empty TypeError.
const CONNECT = { timeout: 15_000, interval: 1000 } as const;

const PageCases = z.object({
  cases: z.object({ ringExalted: z.object({ response: z.looseObject({}) }) }),
});
const Targets = z.array(
  z.looseObject({ type: z.string(), url: z.string(), webSocketDebuggerUrl: z.string() }),
);
const CdpReply = z.looseObject({
  id: z.number().optional(),
  result: z.looseObject({}).optional(),
  error: z.looseObject({ message: z.string() }).optional(),
});
const Evaluated = z.looseObject({ result: z.looseObject({ value: z.unknown().optional() }) });
const PriceBody = z.looseObject({ game: z.string(), itemText: z.string() });

const parsed = <T>(text: string, schema: z.ZodType<T>, name: string): T => {
  const value = parseJson(text, schema, name);
  if (!value.ok) {
    throw new Error(`${name}: ${value.error.issues.map((i) => i.message).join('; ')}`);
  }
  return value.value;
};

const okAnswer = (): string => {
  const text = readFileSync(
    join(repo, 'packages', 'contracts', 'fixtures', 'price', 'page-price-item-poe2.json'),
    'utf8',
  );
  return JSON.stringify(parsed(text, PageCases, 'page-price-item-poe2').cases.ringExalted.response);
};

// The trade data EE2 loads through main's /proxy (apt/0002 -> daemon /trade2/*): empty lists and the fixture's league.
const FIXED_ROUTES = [
  ['GET /status', '{"protocol":1,"ready":true}'],
  ['GET /trade2/data/items', '{"result":[]}'],
  ['GET /trade2/data/stats', '{"result":[]}'],
  [
    'GET /trade2/data/leagues',
    '{"result":[{"id":"Standard","text":"Standard"},{"id":"Hardcore","text":"Hardcore"},{"id":"Forbidden Rites","text":"Forbidden Rites"}]}',
  ],
  ['POST /game/presence', '{"ok":true}'],
] as const;
const PRICE_ROUTE = 'POST /price';

const fixedRoutes = (): Record<string, FakeHandler> =>
  Object.fromEntries(FIXED_ROUTES.map(([route, body]) => [route, () => ({ status: 200, body })]));

/** A home with the daemon's settings.json and token (X42) and an app folder that moves Electron's appData there, then runs APT main. */
const makeHome = (daemon: FakeDaemon): { readonly home: string; readonly app: string } => {
  const home = mkdtempSync(join(tmpdir(), HOME_PREFIX));
  const roaming = join(home, 'Roaming');
  const data = join(home, 'Local', 'ExileWorkbench');
  const app = join(home, 'app');
  for (const dir of [roaming, data, app]) {
    mkdirSync(dir, { recursive: true });
  }
  writeFileSync(join(data, 'settings.json'), JSON.stringify({ daemon: { port: daemon.port } }));
  writeFileSync(join(data, 'daemon-token'), daemon.token);
  writeFileSync(join(app, 'package.json'), '{"name":"ew-overlay-e2e","main":"main.cjs"}');
  writeFileSync(
    join(app, 'main.cjs'),
    [
      "const { app } = require('electron');",
      // A crash ends the run with its stack instead of Electron's modal error box.
      "process.on('uncaughtException', (e) => { console.error('e2e uncaught:', e && e.stack); app.exit(3); });",
      `app.setPath('appData', ${JSON.stringify(roaming)});`,
      // No shortcut, key or game attach reaches the host (wrapper-main.ts).
      ...hostGuardLines(MAIN_JS),
      // The overlay window stays hidden without the game window, so CDP gets no frame: main captures it hidden.
      "app.on('web-contents-created', (_, page) => { page.on('console-message', (event, ...rest) => {",
      `  if ((event.message ?? rest[1]) !== ${JSON.stringify(CAPTURE)}) return;`,
      `  void page.capturePage(undefined, { stayHidden: true }).then((image) => { require('node:fs').writeFileSync(${JSON.stringify(SCREENSHOT)}, image.toPNG()); });`,
      '}); });',
      // The guard's tray record, on the page's ask: what APT's AppTray made through the stub.
      "app.on('web-contents-created', (_, page) => { page.on('console-message', (event, ...rest) => {",
      `  if ((event.message ?? rest[1]) !== ${JSON.stringify(TRAY_MARK)}) return;`,
      `  const g = globalThis.__ewGuard; require('node:fs').writeFileSync(${JSON.stringify(join(home, TRAY_FILE))}, JSON.stringify({ trays: g.trays, realTrayCalls: g.realTrayCalls, externalOpened: g.externalOpened }));`,
      '}); });',
      `require(${JSON.stringify(MAIN_JS)});`,
      '',
    ].join('\n'),
  );
  return { home, app };
};

const httpText = async (url: string): Promise<string> =>
  new Promise((resolve, reject) => {
    get(url, (response) => {
      response.setEncoding('utf8');
      let text = '';
      response.on('data', (chunk: string) => {
        text += chunk;
      });
      response.on('end', () => {
        resolve(text);
      });
      response.on('error', reject);
    }).on('error', reject);
  });

type Cdp = {
  readonly send: (method: string, params?: Readonly<Record<string, unknown>>) => Promise<unknown>;
  readonly evaluate: (expression: string) => Promise<unknown>;
  readonly close: () => void;
};

/** Chrome DevTools Protocol over the page target's socket: one pending reply per command id. */
const connectCdp = async (url: string): Promise<Cdp> => {
  const socket = new WebSocket(url);
  try {
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
      socket.addEventListener(
        'close',
        (event) => {
          reject(
            new Error(`the DevTools socket closed before it opened: code ${String(event.code)}`),
          );
        },
        { once: true },
      );
    });
  } catch (e) {
    socket.close();
    throw e;
  }
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  socket.addEventListener('message', (event) => {
    const reply = parsed(String(event.data), CdpReply, 'cdp reply');
    const waiter = reply.id === undefined ? undefined : pending.get(reply.id);
    if (waiter === undefined || reply.id === undefined) {
      return;
    }
    pending.delete(reply.id);
    if (reply.error) {
      waiter.reject(new Error(reply.error.message));
    } else {
      waiter.resolve(reply.result);
    }
  });
  let next = 0;
  const send = async (method: string, params: Readonly<Record<string, unknown>> = {}) =>
    new Promise<unknown>((resolve, reject) => {
      next += 1;
      pending.set(next, { resolve, reject });
      socket.send(JSON.stringify({ id: next, method, params }));
    });
  const evaluate = async (expression: string): Promise<unknown> => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true });
    return Evaluated.parse(result).result.value;
  };
  return {
    send,
    evaluate,
    close: () => {
      socket.close();
    },
  };
};

// Keeps each page socket so the test can deliver main's event on the socket main writes to (APT server.ts sendEventTo).
const KEEP_SOCKETS =
  'window.__ewSockets = []; const NativeSocket = window.WebSocket; window.WebSocket = class extends NativeSocket { constructor(...args) { super(...args); window.__ewSockets.push(this); } };';

// The event APT main's copy-item action sends once the clipboard holds the copied item (Shortcuts.ts, 'copy-item').
const copyItemEvent = (text: string): string =>
  JSON.stringify({
    name: 'MAIN->CLIENT::item-text',
    payload: {
      target: 'price-check',
      clipboard: text,
      position: { x: 400, y: 300 },
      focusOverlay: true,
    },
  });

const deliver = (event: string): string =>
  `(() => { const s = window.__ewSockets.at(-1); s.dispatchEvent(new MessageEvent('message', { data: ${JSON.stringify(event)} })); return true; })()`;

const PANEL_VIEW =
  "(() => { const p = document.querySelector('.ew-price-panel'); if (p === null) return null; const r = p.getBoundingClientRect(); return { classes: p.className, text: p.textContent, drawn: p.checkVisibility() && r.width > 0 && r.height > 0 && r.right > 0 && r.left < window.innerWidth && r.top < window.innerHeight }; })()";

const Panel = z.object({ classes: z.string(), text: z.string(), drawn: z.boolean() }).nullable();

// Kept at this level for the unpackaged program starting at all.
describe('overlay start', () => {
  slotPerTest();
  const prices: FakeRequest[] = [];
  const stderr: string[] = [];
  let daemon: FakeDaemon | undefined;
  let home: string | undefined;
  let electron: ChildProcess | undefined;
  let exited: Promise<number | null> | undefined;
  let cdp: Cdp | undefined;

  beforeAll(async () => {
    expect(await buildOverlay(testRunId())).toBe(0);
  }, BUILD_MS);

  // Set as the body's last step: a cleanup error fails only a body that passed, never hides a body's own failure.
  let bodyPassed = false;

  // afterEach, not afterAll: the child check of children.ts runs after each test.
  afterEach(async () => {
    try {
      cdp?.close();
      // A running Electron's tree ends first, then what still holds the home, then the home goes (home-cleanup.ts).
      if (electron !== undefined) {
        await endElectron(electron);
      }
      await (electron !== undefined && isRunning(electron) ? undefined : exited);
      await daemon?.close();
      if (home !== undefined && electron !== undefined) {
        await cleanHome(
          home,
          electron,
          electronBinary(ELECTRON_DIR, (path) => readFileSync(path, 'utf8')),
        );
      }
      assertHostClipboardUntouched(stderr.join(''));
    } catch (e) {
      if (bodyPassed) {
        throw e;
      }
      process.stderr.write(`e2e: cleanup after a failed body also failed: ${describeError(e)}\n`);
    } finally {
      // Per test: the next test's cleanup never acts on this test's child or home.
      cdp = undefined;
      electron = undefined;
      exited = undefined;
      home = undefined;
      daemon = undefined;
      bodyPassed = false;
    }
  }, CLEANUP_MS);

  it('the APT main build carries the do-nothing updater, never electron-updater', () => {
    const main = readFileSync(MAIN_JS, 'utf8');
    expect(main).toContain('electron-updater-stub.mjs');
    expect(main).not.toContain('class NsisUpdater');
    expect(main).not.toContain('app-update.yml');
  });

  it(
    'the unpackaged overlay on the fake daemon opens the EE2 price window on ring-rare.txt through copy-item and the panel draws the ok answer',
    async () => {
      rmSync(SCREENSHOT, { force: true });
      mkdirSync(join(repo, '.build', 'e2e'), { recursive: true });
      const answer = okAnswer();
      daemon = await startFakeDaemon({
        ...fixedRoutes(),
        [PRICE_ROUTE]: (request) => {
          prices.push(request);
          return { status: 200, body: answer };
        },
      });
      const made = makeHome(daemon);
      home = made.home;
      const binary = electronBinary(ELECTRON_DIR, (path) => readFileSync(path, 'utf8'));
      const started = spawnTracked(binary, [made.app, await devtoolsFlag()], {
        // Not the home: every helper process would hold its current directory open.
        cwd: tmpdir(),
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      electron = started;
      started.stderr?.on('data', (chunk: Buffer) => stderr.push(chunk.toString('utf8')));
      exited = new Promise((resolve, reject) => {
        started.once('error', reject);
        started.once('close', resolve);
      });
      const port = await vi.waitFor(
        () => {
          const found = DEVTOOLS.exec(stderr.join(''))?.[1];
          if (found === undefined) {
            throw new Error(`no DevTools port yet: ${stderr.join('').slice(-400)}`);
          }
          return found;
        },
        { timeout: START_MS, interval: 25 },
      );
      const findPage = async () => {
        const targets = parsed(
          await httpText(`http://127.0.0.1:${port}/json/list`),
          Targets,
          'targets',
        );
        const found = targets.find((t) => t.type === 'page' && t.url.endsWith('/index.html'));
        if (found === undefined) {
          throw new Error('the overlay page is not loaded yet');
        }
        return found;
      };
      const page = await vi.waitFor(findPage, { timeout: START_MS, interval: 25 });
      // A retry lists the targets again: a failed connect may mean the page's socket URL moved.
      cdp = await vi.waitFor(
        loggingFailures(
          'the DevTools target list and socket connect',
          async (n) => connectCdp((n === 1 ? page : await findPage()).webSocketDebuggerUrl),
          (line) => {
            process.stderr.write(`e2e: ${line}\n`);
          },
        ),
        CONNECT,
      );
      const session = cdp;
      await session.send('Page.enable');
      await session.send('Page.addScriptToEvaluateOnNewDocument', { source: KEEP_SOCKETS });
      await session.send('Page.reload');
      await vi.waitFor(
        async () => {
          const open = await session.evaluate(
            'Array.isArray(window.__ewSockets) && window.__ewSockets.some((s) => s.readyState === 1)',
          );
          expect(open).toBe(true);
        },
        { timeout: START_MS, interval: 25 },
      );

      await session.evaluate(deliver(copyItemEvent(RING)));

      const panel = await vi.waitFor(
        async () => {
          const view = Panel.parse(await session.evaluate(PANEL_VIEW));
          expect(view?.classes).toContain('ew-view-ok');
          return view;
        },
        { timeout: START_MS, interval: 25 },
      );
      expect(panel?.text).toContain('40');
      // Inside the window and not hidden: the EE2 price window is open, not only mounted.
      expect(panel?.drawn).toBe(true);
      expect(prices).toHaveLength(1);
      const body = parsed(prices[0]?.body ?? '', PriceBody, 'price body');
      expect(body.game).toBe('poe2');
      expect(body.itemText.trim()).toBe(RING.trim());

      // The record (AC10): the window as drawn, a PNG from main's capture.
      await session.evaluate(`console.log(${JSON.stringify(CAPTURE)})`);
      const png = await vi.waitFor(
        () => {
          const bytes = readFileSync(SCREENSHOT);
          expect(bytes.subarray(1, 4).toString('latin1')).toBe('PNG');
          return bytes;
        },
        { timeout: START_MS, interval: 25 },
      );
      expect(png.length).toBeGreaterThan(1000);

      // No tray icon on the host: APT's AppTray ran against the stub, named ours, with its icon loaded.
      const trayFile = join(made.home, TRAY_FILE);
      await session.evaluate(`console.log(${JSON.stringify(TRAY_MARK)})`);
      const tray = await vi.waitFor(
        () => parsed(readFileSync(trayFile, 'utf8'), TrayRecord, 'tray record'),
        { timeout: START_MS, interval: 25 },
      );
      expectStubbedTray(tray);
      bodyPassed = true;
    },
    TEST_MS,
  );
});
