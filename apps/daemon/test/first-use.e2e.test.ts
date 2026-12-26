// @layer e2e. What a fresh installation's pages do in a browser over the built daemon (S16 R16 to R19, S14 R27): a click on one choice of an absent settings group is saved and there after a reload, an e-mail saved without a restart logs no error, and no control leaves its panel's head at 700 px.
import { loadScaledMs, slotPerTest } from '@exile-workbench/config/testing';
import { afterEach, describe, expect, it, type TestContext } from 'vitest';
import { openHubBrowser, seenIn, type HubBrowser } from './hub-browser.ts';
import { localDaemons } from './local-daemon.ts';
import { ready, spawnBundleDaemon } from './spawned-daemon.ts';

const TEST_MS = loadScaledMs(60_000);
const RENDER_MS = 10_000;

const panel = (title: string): string =>
  `[...document.querySelectorAll('main section')].find((s) => s.querySelector('h2')?.textContent.trim() === ${JSON.stringify(title)})`;
const button = (title: string, text: string): string =>
  `[...(${panel(title)}?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === ${JSON.stringify(text)})`;
const API_PICKED = `${button('Price search', 'api')}?.getAttribute('aria-pressed')`;
const RELOADED = `performance.getEntriesByType('navigation')[0]?.type`;
const RESTART_OWED = `document.body.innerText.includes('A restart: Your e-mail is saved')`;
const TYPE_CONTACT = `(() => {
  const input = document.querySelector('input[aria-label="Contact"]');
  input.value = 'you@example.com';
  input.dispatchEvent(new Event('input', { bubbles: true }));
})()`;
// Every screen of the menu in turn: the controls whose right edge lies past that of the head they stand in.
const PAST_THE_EDGE = `(async () => {
  const found = [];
  for (const href of [...document.querySelectorAll('nav a')].map((a) => a.getAttribute('href'))) {
    location.hash = href.slice(href.indexOf('#'));
    await new Promise((done) => setTimeout(done, 400));
    const heads = [...document.querySelectorAll('section > header')];
    if (heads.length === 0) found.push(href + ' shows no panel');
    for (const head of heads) {
      const edge = head.getBoundingClientRect().right;
      for (const e of head.querySelectorAll('button, input, a, span'))
        if (e.getBoundingClientRect().right > edge) found.push(href + ' ' + (e.textContent.trim() || e.tagName));
    }
  }
  return found;
})()`;

const sees = async (browser: HubBrowser, expression: string, value: unknown): Promise<unknown> =>
  seenIn(browser, { expression, timeout: RENDER_MS }, (seen) => {
    expect(seen).toEqual(value);
  });

describe('the pages of a fresh installation', () => {
  slotPerTest();
  const folders = localDaemons();
  const ends: (() => Promise<unknown>)[] = [];
  afterEach(async () => {
    for (const end of ends.splice(0).toReversed()) {
      await end();
    }
    await folders.clean();
  });

  const open = async (
    path: string,
    { width, skip }: { readonly width: number; readonly skip: TestContext['skip'] },
  ): Promise<HubBrowser> => {
    const daemon = spawnBundleDaemon(await folders.folder({}));
    ends.push(async () => {
      daemon.child.kill();
      return daemon.exited;
    });
    const url = `http://127.0.0.1:${String(await ready(daemon))}${path}`;
    const browser = await openHubBrowser({ url, width, height: 900 });
    if (browser.kind === 'no-browser') {
      return skip(`did not run: no Chromium-family browser at ${browser.searched.join(', ')}`);
    }
    ends.push(browser.close);
    return browser;
  };

  it(
    'a click on api under Price search is saved and stands after a reload',
    { timeout: TEST_MS },
    async ({ skip }) => {
      const browser = await open('/hub/launcher.html', { width: 960, skip });
      await sees(browser, API_PICKED, 'false');
      await browser.evaluate(`${button('Price search', 'api')}.click()`);
      await sees(browser, `${button('Price search', 'Save')}.disabled`, false);
      await browser.evaluate(`${button('Price search', 'Save')}.click()`);
      await sees(browser, `${panel('Price search')}.innerText.includes('saved ')`, true);

      await browser.evaluate('void location.reload()');
      await sees(browser, `[${API_PICKED}, ${RELOADED}]`, ['true', 'reload']);
      expect(browser.consoleErrors()).toEqual([]);
    },
  );

  it(
    'an e-mail saved without a restart owes one and logs no error',
    { timeout: TEST_MS },
    async ({ skip }) => {
      const browser = await open('/hub/launcher.html', { width: 960, skip });
      await sees(browser, `${button('Trade site', 'Save')}?.disabled`, true);
      await browser.evaluate(TYPE_CONTACT);
      await sees(browser, `${button('Trade site', 'Save')}.disabled`, false);
      await browser.evaluate(`${button('Trade site', 'Save')}.click()`);
      await sees(browser, RESTART_OWED, true);

      await browser.evaluate('void location.reload()');
      await sees(browser, `[${RESTART_OWED}, ${RELOADED}]`, [true, 'reload']);
      expect(browser.consoleErrors()).toEqual([]);
    },
  );

  it(
    'at 700 px no control of any screen passes the edge of its panel head',
    { timeout: TEST_MS },
    async ({ skip }) => {
      const browser = await open('/hub/?game=poe1', { width: 700, skip });
      await sees(browser, `document.querySelectorAll('nav a').length > 8`, true);
      expect(await browser.evaluate(PAST_THE_EDGE)).toEqual([]);
    },
  );
});
