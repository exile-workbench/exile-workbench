// @layer e2e. PROPOSED 11.12.2026: the Status screen's Session row and the Configure page's Trade session field in a real browser over the built daemon, its /status answer faked in the page as a refused stored cookie, no cookie, and a saved one; the refused text fits its row and badge at the user's size and the narrow one, and each state's PNG lands in .build/ for the user.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadScaledMs, slotPerTest } from '@exile-workbench/config/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openHubBrowser, seenIn, type HubBrowser } from './hub-browser.ts';
import { localDaemons } from './local-daemon.ts';
import { ready, spawnBundleDaemon, type Daemon } from './spawned-daemon.ts';

type Fake = 'refused' | 'none' | 'saved';

const TEST_TIMEOUT_MS = loadScaledMs(180_000);
const PAINT_MS = 10_000;
const SHOTS = fileURLToPath(new URL('../../../.build/hub-session-refused/', import.meta.url));
const REFUSED = 'refused by the trade site';
const HINT = 'If a search works on the trade site in your browser';
const ACCOUNT = 'example-account';
/** The text each state's Session row and Trade session badge read. */
const SAYS = {
  refused: { status: REFUSED, launcher: REFUSED },
  none: { status: 'no session', launcher: 'no session' },
  saved: { status: 'cookie saved', launcher: 'session present' },
} as const satisfies Readonly<Record<Fake, { status: string; launcher: string }>>;
/** The user's size and the narrowest each page is tested at: hub-poe1's 1280x800, launcher-page's 960x720. */
const PAGES = [
  {
    page: 'status',
    path: '#/run/status',
    sizes: [
      { width: 1920, height: 1080 },
      { width: 1280, height: 800 },
    ],
  },
  {
    page: 'launcher',
    path: 'launcher.html',
    sizes: [
      { width: 1920, height: 1080 },
      { width: 960, height: 720 },
    ],
  },
] as const;
type Page = (typeof PAGES)[number]['page'];

// A release build's revision and a store path with no user folder: the temp folder's path and the dirty tree's
// revision would put the machine's user name in the PNG and wrap rows the user never sees.
const REVISION = '1638d16';
const STORE_PATH = 'C:\\ExileWorkbench\\state-poe2.db';

// The daemon's own /status answer with the state's session members, a placeholder account, revision and store path, every other member as served.
const fakeStatus = (fake: Fake): string => `(() => {
  const real = window.fetch.bind(window);
  const placed = (store) => (store ? { ...store, path: ${JSON.stringify(STORE_PATH)} } : store);
  window.fetch = async (url, init) => {
    const response = await real(url, init);
    if (new URL(String(url), location.href).pathname !== '/status' || !response.ok) return response;
    const { sessionRefused: _served, ...body } = await response.json();
    const next = { ...body, revision: ${JSON.stringify(REVISION)}, store: placed(body.store), ...('storePoe1' in body ? { storePoe1: placed(body.storePoe1) } : {}), session: ${String(fake === 'saved')}, config: { ...body.config, accountName: ${JSON.stringify(ACCOUNT)} }, ...(${String(fake === 'refused')} ? { sessionRefused: true } : {}) };
    return new Response(JSON.stringify(next), { status: response.status, headers: response.headers });
  };
})();`;

const boxJs = (element: string): string =>
  `(() => { const e = ${element}; if (!e) return null; const r = e.getBoundingClientRect(); return { right: r.right, height: r.height, scroll: e.scrollWidth, client: e.clientWidth }; })()`;
const SESSION_ROW = `[...document.querySelectorAll('tr')].find((tr) => tr.querySelector('th')?.textContent.trim() === 'Session')`;
const SESSION_BADGE = `${SESSION_ROW}?.querySelector('td > *')`;
const FIELD = `[...document.querySelectorAll('h2')].find((h) => h.textContent.trim() === 'Trade session')?.parentElement`;
const FIELD_BADGE = `${FIELD}?.querySelector('h2 + *')`;
const HINT_P = `[...document.querySelectorAll('p')].find((p) => p.textContent.includes(${JSON.stringify(HINT)}))`;
// Every row and panel head top, and every value cell's left edge, of the Status screen: nothing else moves, and the value
// column does not shift, when the Session row's text changes.
const ROW_TOPS = `({ tops: [...document.querySelectorAll('tr, section > header')].map((e) => Math.round(e.getBoundingClientRect().top)), lefts: [...document.querySelectorAll('tr > td:first-of-type')].map((e) => Math.round(e.getBoundingClientRect().left)) })`;
// The page, its panels, tables and cells fit their width.
const OVERFLOW = `[document.documentElement, ...document.querySelectorAll('header, nav, main, section, table, td')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.tagName + ' ' + e.className + ' ' + String(e.scrollWidth) + '>' + String(e.clientWidth))`;
const lineHeight = (element: string): string =>
  `parseFloat(getComputedStyle(${element}).lineHeight)`;

type Box = {
  readonly right: number;
  readonly height: number;
  readonly scroll: number;
  readonly client: number;
};
const isBox = (value: unknown): value is Box =>
  typeof value === 'object' && value !== null && 'height' in value && 'scroll' in value;

const boxOf = async (browser: HubBrowser, element: string): Promise<Box> => {
  const value = await browser.evaluate(boxJs(element));
  if (!isBox(value)) {
    throw new Error(`no element for ${element}`);
  }
  return value;
};

/** Waits for the state's text, checks the fit, writes the PNG; answers the Status screen's row tops. */
const check = async (
  browser: HubBrowser,
  o: { readonly page: Page; readonly fake: Fake; readonly narrow: boolean; readonly name: string },
): Promise<unknown> => {
  const { page, fake, name } = o;
  const badge = page === 'status' ? SESSION_BADGE : FIELD_BADGE;
  await seenIn(
    browser,
    { expression: `${badge}?.textContent.trim() ?? null`, timeout: PAINT_MS },
    (said) => {
      expect(said).toBe(SAYS[fake][page]);
    },
  );
  const text = String(await browser.evaluate('document.body.innerText'));
  expect(text.includes(HINT), name).toBe(page === 'launcher' && fake === 'refused');
  expect(text.includes(ACCOUNT) || page === 'launcher', name).toBe(true);
  // One line, its text whole inside the badge, the badge inside its row or field.
  const box = await boxOf(browser, badge);
  expect(box.height, name).toBeLessThan(
    Number(await browser.evaluate(lineHeight(badge))) * 1.5 + 8,
  );
  expect(box.scroll, name).toBeLessThanOrEqual(box.client + 1);
  const holder = await boxOf(browser, page === 'status' ? SESSION_ROW : FIELD);
  expect(box.right, name).toBeLessThanOrEqual(holder.right + 1);
  expect(await browser.evaluate(OVERFLOW), name).toEqual([]);
  if (page === 'launcher' && fake === 'refused' && !o.narrow) {
    const hint = await boxOf(browser, HINT_P);
    expect(hint.height, name).toBeLessThan(
      Number(await browser.evaluate(lineHeight(HINT_P))) * 1.5,
    );
  }
  await browser.screenshot(join(SHOTS, `${name}.png`));
  return page === 'status' ? browser.evaluate(ROW_TOPS) : null;
};

type View = {
  readonly page: Page;
  readonly path: string;
  readonly size: { readonly width: number; readonly height: number };
  readonly narrow: boolean;
};
const VIEWS: readonly View[] = PAGES.flatMap(({ page, path, sizes }) =>
  sizes.map((size, index) => ({ page, path, size, narrow: index > 0 })),
);

/** One view under one state, in a fresh browser whose /status is faked: the page's row tops. */
const render = async (base: string, view: View, fake: Fake): Promise<unknown> => {
  const { page, path, size, narrow } = view;
  const name = `${page}-${fake}-${String(size.width)}x${String(size.height)}`;
  const browser = await openHubBrowser({
    url: `${base}${path}`,
    ...size,
    beforeLoad: fakeStatus(fake),
  });
  // The PNGs are this file's product: no browser fails the run, never a skip that reads as done.
  if (browser.kind === 'no-browser') {
    throw new Error(`did not run: no Chromium-family browser at ${browser.searched.join(', ')}`);
  }
  try {
    const tops = await check(browser, { page, fake, narrow, name });
    expect(browser.consoleErrors(), name).toEqual([]);
    return tops;
  } finally {
    await browser.close();
  }
};

// Kept at this level for the drawn row and field, and their width.
describe.concurrent('hub session refused render, every window hidden', () => {
  slotPerTest();
  const folders = localDaemons();
  const world: { base: string; daemon: Daemon | null } = { base: '', daemon: null };
  beforeAll(async () => {
    // Nothing leaves the machine: no contact builds no trade transport, and both poe.ninja jobs are off (as hub-poe1).
    const dataDir = await folders.folder({
      ninja: { enabled: false },
      'ninja-poe1': { enabled: false },
    });
    world.daemon = spawnBundleDaemon(dataDir);
    world.base = `http://127.0.0.1:${String(await ready(world.daemon))}/hub/`;
  }, TEST_TIMEOUT_MS);
  afterAll(async () => {
    world.daemon?.child.kill();
    await world.daemon?.exited;
    await folders.clean();
  });

  it.for(VIEWS)(
    'on $page at $size.width a refused stored cookie reads refused on one line with no overflow, no session and a saved cookie their own words, every Status row where it is with no session',
    { timeout: TEST_TIMEOUT_MS },
    async (view, { expect }) => {
      // One after another: a test holds one slot.
      const none = await render(world.base, view, 'none');
      const refused = await render(world.base, view, 'refused');
      await render(world.base, view, 'saved');

      expect(refused, `${view.page} rows`).toEqual(none);
    },
  );
});
