// @layer e2e. S32 R11, R12, AC12, AC13 (the e2e parts): the trade and trade2 stub pages' search and fetch each reach the temp daemon as one observe with origin browser, search then fetch; a recorded 429 is observed as a 429; unpaired nothing is sent; with the daemon gone the page's own requests still complete.
import { BankObserveRequestSchema, parseJsonText } from '@exile-workbench/contracts';
import type { BrowserContext } from 'playwright';
import { afterAll, beforeAll, describe, expect as shared, it, vi } from 'vitest';
import { STUB_PAGES, tradeRoutes, type Game } from '../fixtures/stubs/answers.ts';
import { builtExtension } from '../harness/build.ts';
import { withTempDaemon } from '../harness/daemon.ts';
import { withExtension } from '../harness/launch.ts';
import { startRecordingProxy, type RecordingProxy } from '../harness/recording-proxy.ts';
import { startTlsServer, type TlsServer } from '../harness/tls-server.ts';
import { loadScaledMs, slotPerTest } from '@exile-workbench/config/testing';

const GGG_HOST = 'www.pathofexile.com';
const TEST_MS = loadScaledMs(90_000);
const PAGE_MS = 15_000;
const SETUP_MS = loadScaledMs(30_000);

type Run = { extensionDir: string; servers: TlsServer[] };
// The run's built extension and the file's two stub servers (plain and with the PoE1 search answering 429).
const newRun = (): Run => ({ extensionDir: '', servers: [] });
const run = newRun();

const server = (index: number): TlsServer => {
  const found = run.servers[index];
  if (found === undefined) {
    throw new Error('the stub servers did not start: see beforeAll');
  }
  return found;
};

beforeAll(async () => {
  run.extensionDir = await builtExtension();
  run.servers = [
    await startTlsServer(tradeRoutes(), GGG_HOST),
    await startTlsServer(tradeRoutes({ limitedSearch: 'poe1' }), GGG_HOST),
    await startTlsServer(tradeRoutes({ resetSearch: 'poe1' }), GGG_HOST),
  ];
}, SETUP_MS);

afterAll(async () => {
  await Promise.all(run.servers.map(async (s) => s.close()));
});

// Stores a pairing with `origin` from the popup page's context, as Confirm does.
const pair = async (context: BrowserContext, extensionId: string, pairing: object) => {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await popup.evaluate(`chrome.storage.local.set({ 'ew.pairing': ${JSON.stringify(pairing)} })`);
  await popup.close();
};

const visit = async (context: BrowserContext, game: Game): Promise<string> => {
  const page = await context.newPage();
  await page.goto(`https://${GGG_HOST}${STUB_PAGES[game]}`);
  const title = await vi.waitFor(
    async () => {
      const now = await page.title();
      shared(now).toMatch(/^(?:done|failed) /u);
      return now;
    },
    { timeout: PAGE_MS, interval: 25 },
  );
  await page.close();
  return title;
};

const observes = (proxy: RecordingProxy) =>
  proxy.calls
    .filter((c) => c.method === 'POST' && c.path === '/bank/observe')
    .map((c) => {
      const parsed = parseJsonText(c.body);
      const body = BankObserveRequestSchema.safeParse(parsed.ok ? parsed.value : null);
      return {
        status: c.status,
        family: body.data?.family,
        origin: body.data?.origin,
        httpStatus: body.data?.status,
      };
    });

// Each test's own expect: vitest's shared one loses its test, and its poll with it, when a test beside it ends.
// Kept at this level for the content script seeing a real page's requests.
describe.concurrent('tap', () => {
  slotPerTest();
  it(
    "the trade2 and trade stub pages' search and fetch each reach the temp daemon as one observe with origin browser, families search then fetch, and the 429 case is observed as a 429",
    async ({ expect }) => {
      await withTempDaemon(async (daemon) => {
        const proxy = await startRecordingProxy(daemon.port);
        try {
          const pairing = { origin: `http://127.0.0.1:${String(proxy.port)}`, token: daemon.token };
          await withExtension(
            {
              extensionDir: run.extensionDir,
              hostMap: { [GGG_HOST]: server(0).port },
              ownPorts: [proxy.port],
            },
            async ({ context, extensionId }) => {
              await pair(context, extensionId, pairing);
              expect(await visit(context, 'poe2')).toBe('done 200 200');
              await expect.poll(() => observes(proxy).length, { timeout: PAGE_MS }).toBe(2);
              expect(await visit(context, 'poe1')).toBe('done 200 200');
              await expect.poll(() => observes(proxy).length, { timeout: PAGE_MS }).toBe(4);
            },
          );
          expect(observes(proxy)).toEqual([
            { status: 200, family: 'search', origin: 'browser', httpStatus: 200 },
            { status: 200, family: 'fetch', origin: 'browser', httpStatus: 200 },
            { status: 200, family: 'search', origin: 'browser', httpStatus: 200 },
            { status: 200, family: 'fetch', origin: 'browser', httpStatus: 200 },
          ]);

          await withExtension(
            {
              extensionDir: run.extensionDir,
              hostMap: { [GGG_HOST]: server(1).port },
              ownPorts: [proxy.port],
            },
            async ({ context, extensionId }) => {
              await pair(context, extensionId, pairing);
              expect(await visit(context, 'poe1')).toBe('done 429 200');
              await expect.poll(() => observes(proxy).length, { timeout: PAGE_MS }).toBe(6);
            },
          );
          expect(observes(proxy).slice(4)).toEqual([
            { status: 200, family: 'search', origin: 'browser', httpStatus: 429 },
            { status: 200, family: 'fetch', origin: 'browser', httpStatus: 200 },
          ]);
        } finally {
          await proxy.close();
        }
      });
    },
    TEST_MS,
  );

  it(
    "unpaired, the daemon receives no observe, and with the daemon stopped the stub page's requests complete",
    async ({ expect }) => {
      await withTempDaemon(async (daemon) => {
        const proxy = await startRecordingProxy(daemon.port);
        try {
          await withExtension(
            {
              extensionDir: run.extensionDir,
              hostMap: { [GGG_HOST]: server(0).port },
              ownPorts: [proxy.port],
            },
            async ({ context, extensionId }) => {
              expect(await visit(context, 'poe1')).toBe('done 200 200');
              // The positive control of "no observe": a paired visit in the same browser is seen.
              await pair(context, extensionId, {
                origin: `http://127.0.0.1:${String(proxy.port)}`,
                token: daemon.token,
              });
              expect(await visit(context, 'poe1')).toBe('done 200 200');
              await expect.poll(() => observes(proxy).length, { timeout: PAGE_MS }).toBe(2);

              await daemon.stop();
              expect(await visit(context, 'poe2')).toBe('done 200 200');
            },
          );
          expect(observes(proxy)).toHaveLength(2);
        } finally {
          await proxy.close();
        }
      });
    },
    TEST_MS,
  );

  it(
    'a trade request that got no HTTP answer (the connection reset) sends no observe, while an answered page on the same host does (AC14)',
    async ({ expect }) => {
      await withTempDaemon(async (daemon) => {
        const proxy = await startRecordingProxy(daemon.port);
        try {
          await withExtension(
            {
              extensionDir: run.extensionDir,
              hostMap: { [GGG_HOST]: server(2).port },
              ownPorts: [proxy.port],
            },
            async ({ context, extensionId }) => {
              await pair(context, extensionId, {
                origin: `http://127.0.0.1:${String(proxy.port)}`,
                token: daemon.token,
              });
              expect(await visit(context, 'poe1')).toMatch(/^failed /u);
              // The positive control: the answered PoE2 page on the same server is observed.
              expect(await visit(context, 'poe2')).toBe('done 200 200');
              await expect.poll(() => observes(proxy).length, { timeout: PAGE_MS }).toBe(2);
            },
          );
          expect(observes(proxy).map((o) => o.family)).toEqual(['search', 'fetch']);
          expect(server(2).requests).toContainEqual({
            method: 'POST',
            path: '/api/trade/search/Standard',
          });
        } finally {
          await proxy.close();
        }
      });
    },
    TEST_MS,
  );
});
