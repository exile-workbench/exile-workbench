// @layer e2e. S33 R12 (end to end), AC11: on the recorded PoE2 pobb.in page with its recorded /raw, a middle click on a gear item, a tree jewel and a skill gem each asks the temp daemon's bank for one click search and opens one inactive tab at the PoE2 golden URL under the daemon's PoE2 league; an unsupported slot, no PoE2 league and a /raw that is a PoE1 build each toast and ask nothing. One browser for the file; each test starts its own temp daemon (a child process may not outlive a test, packages/config/testing/children.ts) and opens its own page, and closes the tabs it made.
import {
  loadScaledMs,
  PROGRAM_MS,
  readFixture,
  slotPerFile,
} from '@exile-workbench/config/testing';
import { parseJsonText } from '@exile-workbench/contracts';
import type { Locator, Page } from 'playwright';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { field, list, str } from '../golden-builds.ts';
import { tradeRoutes } from '../fixtures/stubs/answers.ts';
import {
  POBBIN_POE2_PATH,
  POBBIN_POE2_RAW_URL,
  pobbinPoe2Raw,
  pobbinPoe2Routes,
  pobbinRaw,
} from '../fixtures/stubs/pobbin-raw.ts';
import { builtExtension } from '../harness/build.ts';
import { withTempDaemon } from '../harness/daemon.ts';
import { launchExtension, type LaunchedExtension } from '../harness/launch.ts';
import { startRecordingProxy, type RecordingProxy } from '../harness/recording-proxy.ts';
import {
  clickUntilToast,
  grants,
  regionsLine,
  tabsOf,
  toastRegions,
} from '../harness/search-page.ts';
import { startTlsServer, type TlsServer } from '../harness/tls-server.ts';

const POBBIN_HOST = 'pobb.in';
const GGG_HOST = 'www.pathofexile.com';
const TEST_MS = loadScaledMs(60_000);
const STEP_MS = 15_000;
const SETUP_MS = loadScaledMs(60_000);
// The daemon's PoE2 league as /status stores it: not the golden's "Standard", so the URL's league is provably this one,
// and with spaces, so its percent-encoding is part of the check.
const POE2_LEAGUE = 'Dawn of the Hunt';
const ONE_CLICK_SEARCH = { family: 'search', origin: 'browser-ext', priority: 'click' } as const;
const UNSUPPORTED_SLOT_TEXT = 'this PoE2 item slot is not supported yet: nothing was searched';
const NO_POE2_LEAGUE_TEXT = 'set the PoE2 league in Exile Workbench';
const NOT_POB2_TEXT = "pobb.in's answer is not a PoE2 Path of Building build";

type Run = {
  extensionDir: string;
  pobbin: TlsServer | null;
  trade: TlsServer | null;
  browser: LaunchedExtension | null;
  popup: Page | null;
  /** The browser's own tabs and the popup: every other one is a test's. */
  ownTabs: readonly number[];
};
// The file's built extension, stub servers and browser, set once in beforeAll and read-only after.
const newRun = (): Run => ({
  extensionDir: '',
  pobbin: null,
  trade: null,
  browser: null,
  popup: null,
  ownTabs: [],
});
const run = newRun();

const ready = <T>(value: T | null): T => {
  if (value === null) {
    throw new Error('the file did not start: see beforeAll');
  }
  return value;
};

const tabIds = async (popup: Page): Promise<readonly number[]> =>
  popup.evaluate('chrome.tabs.query({}).then((tabs) => tabs.map((t) => t.id))');

slotPerFile();
beforeAll(async () => {
  run.extensionDir = await builtExtension();
  run.pobbin = await startTlsServer(pobbinPoe2Routes(), POBBIN_HOST);
  run.trade = await startTlsServer(tradeRoutes(), GGG_HOST);
  run.browser = await launchExtension({
    extensionDir: run.extensionDir,
    hostMap: { [POBBIN_HOST]: run.pobbin.port, [GGG_HOST]: run.trade.port },
  });
  const { context, extensionId } = run.browser;
  // The opened trade tab's page, answered without TLS: a tab the extension opens may load before the context's
  // certificate exception reaches it, and then shows Chrome's error page.
  await context.route(`https://${GGG_HOST}/trade2/**`, async (route) => {
    await route.fulfill({ status: 200, contentType: 'text/html', body: '<title>trade</title>' });
  });
  run.popup = await context.newPage();
  // A page of the extension that is no popup: an open popup reads the daemon's leagues over the stored ones.
  await run.popup.goto(`chrome-extension://${extensionId}/manifest.json`);
  run.ownTabs = await tabIds(run.popup);
}, SETUP_MS);

// By id: a tab still opening has no address the extension may read. A second tab here is a second search of one click.
afterEach(async () => {
  const popup = ready(run.popup);
  const left = async (): Promise<readonly number[]> =>
    (await tabIds(popup)).filter((id) => !run.ownTabs.includes(id));
  const opened = await left();
  await popup.evaluate(`chrome.tabs.remove(${JSON.stringify(opened)})`);
  await expect.poll(left, { timeout: STEP_MS }).toEqual([]);
  expect(opened.length).toBeLessThanOrEqual(1);
}, SETUP_MS);

afterAll(async () => {
  await run.browser?.close();
  await Promise.all([run.pobbin?.close(), run.trade?.close()]);
}, PROGRAM_MS.cleanup);

type GoldenTarget = {
  readonly itemName: string;
  readonly unmatched: readonly string[];
  readonly url: string;
};

// The frozen PoE2 golden's entry for a target, its URL moved to the daemon's league.
const golden = (matches: (target: unknown) => boolean): GoldenTarget => {
  const parsed = parseJsonText(
    readFixture('apps/browser-ext/test/fixtures/golden/poe2/build-poe2.golden.json'),
  );
  const entry = list(field(parsed.ok ? parsed.value : null, 'entries')).find((e) =>
    matches(field(e, 'target')),
  );
  const url = str(field(entry, 'url'));
  const page = '/trade2/search/poe2/';
  const at = url.indexOf(page) + page.length;
  return {
    itemName: str(field(entry, 'itemName')),
    unmatched: list(field(entry, 'unmatched')).map(str),
    url: `${url.slice(0, at)}${encodeURIComponent(POE2_LEAGUE)}${url.slice(url.indexOf('?'))}`,
  };
};

const tradeTabs = async () =>
  (await tabsOf(ready(run.popup))).filter((t) =>
    (t.pendingUrl ?? t.url ?? '').startsWith(`https://${GGG_HOST}/`),
  );

type Session = { readonly poe2League: string; readonly raw: string };

/**
 * A fresh PoE2 page paired with the test's own temp daemon (behind a recording proxy), the daemon's leagues stored and
 * /raw answering `raw`; `use` runs on it, then the page, the route and the daemon are gone; afterEach
 * closes the trade tab.
 */
const onPoe2Page = async (
  session: Session,
  use: (page: Page, proxy: RecordingProxy) => Promise<void>,
): Promise<void> => {
  const { context } = ready(run.browser);
  const popup = ready(run.popup);
  await withTempDaemon(async (daemon) => {
    const proxy = await startRecordingProxy(daemon.port);
    // The browser's loopback guard records every loopback answer from a port it was not launched with; this test's
    // proxy is the one port it may add, so the test fails on any other stray from its own window.
    const strayFrom = ready(run.browser).strays().length;
    const stored = {
      'ew.pairing': { origin: `http://127.0.0.1:${String(proxy.port)}`, token: daemon.token },
      'ew.leagues': { poe1: 'Standard', poe2: session.poe2League },
    };
    await popup.evaluate(`chrome.storage.local.set(${JSON.stringify(stored)})`);
    await context.route(POBBIN_POE2_RAW_URL, async (route) => {
      await route.fulfill({ status: 200, contentType: 'text/plain', body: session.raw });
    });
    const page = await context.newPage();
    try {
      await page.goto(`https://${POBBIN_HOST}${POBBIN_POE2_PATH}`);
      await use(page, proxy);
    } finally {
      await page.close();
      await context.unroute(POBBIN_POE2_RAW_URL);
      await proxy.close();
    }
    const strays = ready(run.browser)
      .strays()
      .slice(strayFrom)
      .filter((url) => Number(new URL(url).port) !== proxy.port);
    expect(strays).toEqual([]);
  });
};
const openedText = (target: GoldenTarget): string =>
  target.unmatched.length === 0
    ? `Opened "${target.itemName}"`
    : [
        `Opened "${target.itemName}". ${String(target.unmatched.length)} lines were not searched:`,
        ...target.unmatched.map((line) => `- ${line}`),
      ].join('\n');

// One armed middle click on the target: the polite region reads the golden's item (and its left-out lines), one grant
// reaches the daemon, and one inactive tab opens right after the pobb.in tab at the golden URL.
const searchesOnce = async (
  target: (page: Page) => Locator,
  expected: GoldenTarget,
): Promise<void> => {
  await onPoe2Page({ poe2League: POE2_LEAGUE, raw: pobbinPoe2Raw() }, async (page, proxy) => {
    expect(await tradeTabs()).toEqual([]);
    await clickUntilToast(page, target(page));
    await expect
      .poll(async () => toastRegions(page), { timeout: STEP_MS })
      .toEqual([
        { role: 'status', text: openedText(expected) },
        { role: 'alert', text: '' },
      ]);
    expect(grants(proxy)).toEqual([ONE_CLICK_SEARCH]);
    await expect
      .poll(async () => (await tradeTabs()).map((t) => t.pendingUrl ?? t.url), {
        timeout: STEP_MS,
      })
      .toEqual([expected.url]);
    const pobbin = (await tabsOf(ready(run.popup))).find((t) =>
      (t.url ?? '').startsWith(`https://${POBBIN_HOST}/`),
    );
    expect(await tradeTabs()).toEqual([
      expect.objectContaining({ index: (pobbin?.index ?? -2) + 1, active: false }),
    ]);
  });
};

// A click the page or the worker refuses: the alert region reads `text`, no grant reaches the daemon, no tab opens.
const refuses = async (
  session: Session,
  click: (page: Page) => Promise<void>,
  text: string,
): Promise<void> => {
  await onPoe2Page(session, async (page, proxy) => {
    await click(page);
    await expect
      .poll(async () => regionsLine(page), { timeout: STEP_MS })
      .toBe(`status: | alert: ${text}`);
    expect(grants(proxy)).toEqual([]);
    expect(await tradeTabs()).toEqual([]);
  });
};

const helmet = (page: Page): Locator => page.locator('img.item.helmet');

describe('pobbin PoE2 search', () => {
  it(
    "a middle click on the recorded PoE2 page's helmet makes the temp daemon receive one click search grant and opens one inactive tab right after the pobb.in tab at the PoE2 golden URL under /trade2/search/poe2/<the daemon's PoE2 league>",
    async () => {
      await searchesOnce(
        helmet,
        golden((t) => field(t, 'slot') === 'Helmet'),
      );
    },
    TEST_MS,
  );

  it(
    'a middle click on the first tree jewel (Megalomaniac) opens its golden URL with one grant, and the polite region reads the partial search with its two not-searched lines',
    async () => {
      const expected = golden((t) => field(t, 'socketIndex') === 0);
      expect(expected.unmatched).toEqual(['Allocates Forthcoming', 'Allocates Roil']);
      await searchesOnce((page) => page.locator('img.item.socket').first(), expected);
    },
    TEST_MS,
  );

  it(
    'a middle click on the first skill gem (Flameblast) opens its golden URL with one grant',
    async () => {
      await searchesOnce(
        (page) => page.locator('[data-gem-id]').first(),
        golden((t) => field(t, 'gemIndex') === 0),
      );
    },
    TEST_MS,
  );

  it(
    'an unsupported PoE2 slot (an inserted img.item.charm1) clicked three times toasts not supported yet, asks the bank nothing and opens no tab',
    async () => {
      await refuses(
        { poe2League: POE2_LEAGUE, raw: pobbinPoe2Raw() },
        async (page) => {
          await page.evaluate(() => {
            document
              .querySelector('.inventory')
              ?.insertAdjacentHTML('afterbegin', '<img class="item charm1" alt="Stone Charm">');
          });
          const charm = page.locator('img.item.charm1');
          await clickUntilToast(page, charm);
          await charm.click({ button: 'middle' });
          await charm.click({ button: 'middle' });
        },
        UNSUPPORTED_SLOT_TEXT,
      );
    },
    TEST_MS,
  );

  it(
    'with no PoE2 league stored, a middle click on the helmet toasts set the PoE2 league in Exile Workbench and asks the bank nothing',
    async () => {
      await refuses(
        { poe2League: '', raw: pobbinPoe2Raw() },
        async (page) => {
          await clickUntilToast(page, helmet(page));
        },
        NO_POE2_LEAGUE_TEXT,
      );
    },
    TEST_MS,
  );

  it(
    "the PoE2 page whose /raw answers a PoE1 build toasts pobb.in's answer is not a PoE2 Path of Building build and asks the bank nothing",
    async () => {
      await refuses(
        { poe2League: POE2_LEAGUE, raw: pobbinRaw() },
        async (page) => {
          await clickUntilToast(page, helmet(page));
        },
        NOT_POB2_TEXT,
      );
    },
    TEST_MS,
  );
});
