// @layer e2e. The extension with an empty storage and no program, in a real Chrome: the first middle click on a pobb.in item asks the trade site's two league lists and opens the trade search in the current league; the popup shows the same lists without asking again, and its pick names the next address. Only the real browser shows that the worker may read the site's list, that the pick reaches the worker through storage, and which address a tab opens at.
import { AxeBuilder } from '@axe-core/playwright';
import { loadScaledMs, readFixture, slotPerTest } from '@exile-workbench/config/testing';
import { parseJsonText } from '@exile-workbench/contracts';
import type { BrowserContext, Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  POBBIN_BUILD_PATH,
  POBBIN_POE2_PATH,
  POBBIN_POE2_RAW_URL,
  POBBIN_RAW_URL,
  pobbinPoe2Raw,
  pobbinPoe2Routes,
  pobbinRaw,
  pobbinRoutes,
} from '../fixtures/stubs/pobbin-raw.ts';
import { field, list, str } from '../golden-builds.ts';
import { builtExtension } from '../harness/build.ts';
import { withExtension } from '../harness/launch.ts';
import { clickUntilToast, regionsLine, tabsOf } from '../harness/search-page.ts';
import { startTlsServer, type TlsServer } from '../harness/tls-server.ts';

const POBBIN_HOST = 'pobb.in';
const TRADE = 'https://www.pathofexile.com';
const TEST_MS = loadScaledMs(60_000);
const SETUP_MS = loadScaledMs(30_000);
const STEP_MS = 15_000;

const league = (id: string, realm: string) => ({ id, realm, text: id });
const siteLists = (): Readonly<Record<string, unknown>> => ({
  [`${TRADE}/api/trade/data/leagues`]: {
    result: [
      league('Hardcore Covens', 'pc'),
      league('Covens', 'pc'),
      league('Standard', 'pc'),
      league('Covens', 'sony'),
    ],
  },
  [`${TRADE}/api/trade2/data/leagues`]: {
    result: [league('Dawn of the Hunt', 'poe2'), league('Standard', 'poe2')],
  },
});

type Run = { extensionDir: string; pobbin: TlsServer | null };
const newRun = (): Run => ({ extensionDir: '', pobbin: null });
const run = newRun();

beforeAll(async () => {
  run.extensionDir = await builtExtension();
  run.pobbin = await startTlsServer([...pobbinRoutes(), ...pobbinPoe2Routes()], POBBIN_HOST);
}, SETUP_MS);

afterAll(async () => {
  await run.pobbin?.close();
});

// The frozen address of the helmet of a recorded build, moved to `to` from the golden's Standard.
const helmetUrl = (golden: string, to: string): string => {
  const parsed = parseJsonText(readFixture(`apps/browser-ext/test/fixtures/golden/${golden}`));
  const entry = list(field(parsed.ok ? parsed.value : null, 'entries')).find((e) => {
    const target = field(e, 'target');
    const set = field(target, 'set');
    return field(target, 'slot') === 'Helmet' && (set === undefined || set === 'Level 1-30 {1}');
  });
  return str(field(entry, 'url')).replace('/Standard?', `/${encodeURIComponent(to)}?`);
};

/** The stand-ins of every address the extension reaches; answers the league lists it asked, in order. */
const stubSites = async (context: BrowserContext): Promise<readonly string[]> => {
  const asked: string[] = [];
  for (const [url, body] of [
    [POBBIN_RAW_URL, pobbinRaw()],
    [POBBIN_POE2_RAW_URL, pobbinPoe2Raw()],
  ] as const) {
    await context.route(url, async (route) => {
      await route.fulfill({ status: 200, contentType: 'text/plain', body });
    });
  }
  await context.route(`${TRADE}/**`, async (route) => {
    const url = route.request().url();
    if (url.includes('/api/')) {
      asked.push(url);
      await route.fulfill({ status: 200, json: siteLists()[url] ?? {} });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'text/html', body: '<title>trade</title>' });
  });
  return asked;
};

// One middle click on the page's helmet: the toast, and the address of the tab it opened (closed again).
const clickHelmet = async (context: BrowserContext, popup: Page, path: string) => {
  const page = await context.newPage();
  await page.goto(`https://${POBBIN_HOST}${path}`);
  await clickUntilToast(page, page.locator('img.item.helmet'));
  await expect.poll(async () => regionsLine(page), { timeout: STEP_MS }).toContain('Opened "');
  const toast = await regionsLine(page);
  const opened = async () =>
    (await tabsOf(popup))
      .map((t) => t.pendingUrl ?? t.url ?? '')
      .filter((url) => url.startsWith(`${TRADE}/`));
  await expect.poll(opened, { timeout: STEP_MS }).toHaveLength(1);
  const urls = await opened();
  await popup.evaluate(
    `chrome.tabs.query({ url: '${TRADE}/*' }).then((tabs) => chrome.tabs.remove(tabs.map((t) => t.id)))`,
  );
  await page.close();
  return { toast, opened: urls };
};

describe('the extension on its own', () => {
  slotPerTest();
  it(
    'with an empty storage the first click opens the search in the current trade league of its game, asking the lists once for both games and the popup, and a pick in the popup wins',
    async () => {
      const hostMap = { [POBBIN_HOST]: run.pobbin?.port ?? 0 };
      await withExtension(
        { extensionDir: run.extensionDir, hostMap },
        async ({ context, extensionId }) => {
          const asked = await stubSites(context);
          // Any page of the extension that is no popup: it reads the tabs and the storage, and asks nothing.
          const reader = await context.newPage();
          await reader.goto(`chrome-extension://${extensionId}/manifest.json`);
          expect(await reader.evaluate('chrome.storage.local.get(null)')).toEqual({});

          const first = await clickHelmet(context, reader, POBBIN_POE2_PATH);
          expect(first.opened).toEqual([
            helmetUrl('poe2/build-poe2.golden.json', 'Dawn of the Hunt'),
          ]);
          expect(first.toast).not.toMatch(/bank|Searched in/u);
          expect(new Set(asked)).toEqual(new Set(Object.keys(siteLists())));
          expect(asked).toHaveLength(2);

          const popup = await context.newPage();
          await popup.goto(`chrome-extension://${extensionId}/popup.html`);
          const poe2 = popup.getByLabel('PoE2 league');
          await expect
            .poll(async () => poe2.inputValue(), { timeout: STEP_MS })
            .toBe('Dawn of the Hunt');
          expect(await popup.getByLabel('PoE1 league').inputValue()).toBe('Covens');
          expect(asked).toHaveLength(2);
          expect((await new AxeBuilder({ page: popup }).analyze()).violations).toEqual([]);

          const poe1 = await clickHelmet(context, reader, POBBIN_BUILD_PATH);
          expect(poe1.opened).toEqual([helmetUrl('build1.golden.json', 'Covens')]);
          expect(poe1.toast).not.toMatch(/bank|Searched in/u);

          await poe2.selectOption('Standard');
          await expect
            .poll(async () => reader.evaluate("chrome.storage.local.get('ew.leaguePicks')"))
            .toEqual({ 'ew.leaguePicks': { poe1: '', poe2: 'Standard' } });
          const picked = await clickHelmet(context, reader, POBBIN_POE2_PATH);
          expect(picked.opened).toEqual([helmetUrl('poe2/build-poe2.golden.json', 'Standard')]);
          expect(picked.toast).not.toMatch(/bank|Searched in/u);
        },
      );
    },
    TEST_MS,
  );
});
