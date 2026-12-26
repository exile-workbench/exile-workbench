// @layer e2e. S33 R6 (end to end), AC5: a middle click on an item of the recorded pobb.in page, with the recorded /raw, asks the temp daemon's bank for one click search and opens one inactive tab at the golden URL right after the pobb.in tab; with the bank refusing, nothing opens and the toast says so.
import {
  loadScaledMs,
  LOOPBACK_TIMEOUT_MS,
  loopbackFetch,
  readFixture,
  slotPerTest,
} from '@exile-workbench/config/testing';
import { parseJsonText } from '@exile-workbench/contracts';
import type { BrowserContext, Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { field, list, str } from '../golden-builds.ts';
import { tradeRoutes } from '../fixtures/stubs/answers.ts';
import {
  POBBIN_BUILD_PATH,
  POBBIN_RAW_URL,
  pobbinRaw,
  pobbinRoutes,
} from '../fixtures/stubs/pobbin-raw.ts';
import { builtExtension } from '../harness/build.ts';
import { withTempDaemon } from '../harness/daemon.ts';
import { withExtension } from '../harness/launch.ts';
import { startRecordingProxy } from '../harness/recording-proxy.ts';
import {
  clickUntilToast,
  grants,
  regionsLine,
  tabsOf,
  toastRegions,
} from '../harness/search-page.ts';
import { startTlsServer, type TlsRoute, type TlsServer } from '../harness/tls-server.ts';

const POBBIN_HOST = 'pobb.in';
const GGG_HOST = 'www.pathofexile.com';
const TEST_MS = loadScaledMs(90_000);
const STEP_MS = 15_000;
const SETUP_MS = loadScaledMs(30_000);
// The page's selected gear set and the clicked slot: build1's golden entry for that target names the URL.
const GEAR_SET = 'Level 1-30 {1}';
const SLOT = 'Helmet';
const TRADE_TAB_PREFIX = `https://${GGG_HOST}/trade/search/`;

// The opened trade tab's page: a plain 200, so the tab keeps the URL it was opened at (an empty 404 is Chrome's error page).
const TRADE_TAB_ROUTE = {
  method: 'GET',
  path: /^\/trade\/search\/Standard\?q=/u,
  answer: { status: 200, headers: { 'content-type': 'text/html' }, body: '<title>trade</title>' },
} as const satisfies TlsRoute;

type Run = { extensionDir: string; pobbin: TlsServer | null; trade: TlsServer | null };
// The run's built extension and its two stub servers, set once in beforeAll.
const newRun = (): Run => ({ extensionDir: '', pobbin: null, trade: null });
const run = newRun();

const started = (server: TlsServer | null): TlsServer => {
  if (server === null) {
    throw new Error('the stub servers did not start: see beforeAll');
  }
  return server;
};

beforeAll(async () => {
  run.extensionDir = await builtExtension();
  run.pobbin = await startTlsServer(pobbinRoutes(), POBBIN_HOST);
  run.trade = await startTlsServer([...tradeRoutes(), TRADE_TAB_ROUTE], GGG_HOST);
}, SETUP_MS);

afterAll(async () => {
  await Promise.all([run.pobbin?.close(), run.trade?.close()]);
});

// The old extension's frozen URL of the clicked target (fixtures/golden/build1.golden.json).
const goldenUrl = (): string => {
  const parsed = parseJsonText(
    readFixture('apps/browser-ext/test/fixtures/golden/build1.golden.json'),
  );
  const entry = list(field(parsed.ok ? parsed.value : null, 'entries')).find((e) => {
    const target = field(e, 'target');
    return field(target, 'slot') === SLOT && field(target, 'set') === GEAR_SET;
  });
  return str(field(entry, 'url'));
};

// The recorded 429 observe (S2's observe-429 case): a search answered 429 with retry-after 60.
const rateLimitedObserve = (): unknown => {
  const tape = parseJsonText(readFixture('packages/contracts/fixtures/bank/observe-429.json'));
  return field(tape.ok ? tape.value : null, 'request');
};

// Stores the pairing and the last PoE1 league from an extension page, as Confirm and the popup's /status read do.
const prepare = async (context: BrowserContext, extensionId: string, pairing: object) => {
  const popup = await context.newPage();
  // A page of the extension that is no popup: an open popup reads the daemon's leagues over the stored ones.
  await popup.goto(`chrome-extension://${extensionId}/manifest.json`);
  await popup.evaluate(
    `chrome.storage.local.set({ 'ew.pairing': ${JSON.stringify(pairing)}, 'ew.leagues': { poe1: 'Standard', poe2: '' } })`,
  );
  return popup;
};

const toast = (page: Page) => page.locator('[data-ew-toast]');

describe('pobbin search', () => {
  slotPerTest();
  it(
    "a middle click on an item of the recorded pobb.in page with the recorded /raw makes the temp daemon receive one POST /bank/grant with family search, origin browser-ext, priority click, and one inactive tab opens at the golden URL right after the pobb.in tab; with the temp daemon's bank refusing (a pre-spent search window), no tab opens and the toast reads the bank refused this search",
    async () => {
      const url = goldenUrl();
      await withTempDaemon(async (daemon) => {
        const proxy = await startRecordingProxy(daemon.port);
        try {
          await withExtension(
            {
              extensionDir: run.extensionDir,
              hostMap: {
                [POBBIN_HOST]: started(run.pobbin).port,
                [GGG_HOST]: started(run.trade).port,
              },
              ownPorts: [proxy.port],
            },
            async ({ context, extensionId }) => {
              const raws: string[] = [];
              await context.route(POBBIN_RAW_URL, async (route) => {
                raws.push(route.request().url());
                await route.fulfill({ status: 200, contentType: 'text/plain', body: pobbinRaw() });
              });
              // The opened trade tab's page, answered without TLS: a tab the extension opens may load before the
              // context's certificate exception reaches it, and then shows Chrome's error page.
              await context.route(`${TRADE_TAB_PREFIX}**`, async (route) => {
                await route.fulfill({
                  status: 200,
                  contentType: 'text/html',
                  body: '<title>trade</title>',
                });
              });
              const popup = await prepare(context, extensionId, {
                origin: `http://127.0.0.1:${String(proxy.port)}`,
                token: daemon.token,
              });
              const page = await context.newPage();
              await page.goto(`https://${POBBIN_HOST}${POBBIN_BUILD_PATH}`);
              // The toast's text lives in a closed shadow root: read as a screen reader reads it. Both live regions are
              // in the tree from the script's start, before any toast, and empty.
              await expect
                .poll(async () => toastRegions(page), { timeout: STEP_MS })
                .toEqual([
                  { role: 'status', text: '' },
                  { role: 'alert', text: '' },
                ]);
              await clickUntilToast(page, page.locator('img.item.helmet'));
              await expect
                .poll(async () => regionsLine(page), { timeout: STEP_MS })
                .toMatch(/^status: Opened "[^|]*\| alert: $/u);
              // After its timeout the toast empties; both regions stay in the tree.
              await expect
                .poll(async () => toastRegions(page), { timeout: STEP_MS })
                .toEqual([
                  { role: 'status', text: '' },
                  { role: 'alert', text: '' },
                ]);

              expect(raws).toEqual([POBBIN_RAW_URL]);
              expect(grants(proxy)).toEqual([
                { family: 'search', origin: 'browser-ext', priority: 'click' },
              ]);
              // The tab as the browser holds it, read through chrome.tabs: its URL, place and focus.
              const tradeTabs = async () =>
                (await tabsOf(popup)).filter((t) =>
                  (t.pendingUrl ?? t.url ?? '').startsWith(`https://${GGG_HOST}/`),
                );
              await expect
                .poll(async () => (await tradeTabs()).map((t) => t.pendingUrl ?? t.url), {
                  timeout: STEP_MS,
                })
                .toEqual([url]);
              const tabs = await tabsOf(popup);
              const pobbin = tabs.find((t) => (t.url ?? '').startsWith(`https://${POBBIN_HOST}/`));
              expect(await tradeTabs()).toEqual([
                expect.objectContaining({ index: (pobbin?.index ?? -2) + 1, active: false }),
              ]);

              // The bank refuses: the recorded 429 observed under another origin spends the search window.
              const spent = await loopbackFetch(proxy.port, '/bank/observe', {
                method: 'POST',
                headers: { 'x-apt-token': daemon.token, 'content-type': 'application/json' },
                body: JSON.stringify(rateLimitedObserve()),
                signal: AbortSignal.timeout(LOOPBACK_TIMEOUT_MS),
              });
              expect(spent.status).toBe(200);
              const pagesBefore = context.pages().length;
              await toast(page).evaluate((el) => {
                el.remove();
              });
              await clickUntilToast(page, page.locator('img.item.helmet'));
              await expect
                .poll(async () => regionsLine(page), { timeout: STEP_MS })
                .toMatch(/^status: \| alert: the bank refused this search: retry in \d+ s$/u);
              expect(grants(proxy)).toHaveLength(2);
              expect(context.pages()).toHaveLength(pagesBefore);
            },
          );
        } finally {
          await proxy.close();
        }
      });
    },
    TEST_MS,
  );
});
