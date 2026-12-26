// @layer e2e. S2 R35, R36 (review W3): the Budget screen's Stopped requests panel in a real browser over the built daemon, its /status answer faked in the page with a closed origin and a paused track on a fixture identity; the rows fit at the user's size and the narrow one, and each PNG lands in .build/ for the user.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadScaledMs, slotPerTest } from '@exile-workbench/config/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openHubBrowser, seenIn } from './hub-browser.ts';
import { localDaemons } from './local-daemon.ts';
import { ready, spawnBundleDaemon, type Daemon } from './spawned-daemon.ts';

const TEST_TIMEOUT_MS = loadScaledMs(180_000);
const PAINT_MS = 10_000;
const SHOTS = fileURLToPath(new URL('../../../.build/hub-budget-stops/', import.meta.url));
const SIZES = [
  { width: 1920, height: 1080 },
  { width: 1280, height: 800 },
] as const;

// The daemon's own /status with a fixture identity, a placeholder account and the stops of one closed origin and one pause.
const FAKE_STATUS = `(() => {
  const real = window.fetch.bind(window);
  window.fetch = async (url, init) => {
    const response = await real(url, init);
    if (new URL(String(url), location.href).pathname !== '/status' || !response.ok) return response;
    const body = await response.json();
    const stops = {
      refused: [{ family: 'trade-data', origin: 'local-module-account' }],
      paused: [{ family: 'fetch', priority: 'agent', leftMs: 1500000 }],
    };
    const next = { ...body, config: { ...body.config, accountName: 'example-account' }, budget: body.budget ? { ...body.budget, identity: 'fixture-home', stops } : body.budget };
    return new Response(JSON.stringify(next), { status: response.status, headers: response.headers });
  };
})();`;

const PANEL = `[...document.querySelectorAll('table[aria-label="stopped requests"] tr')].map((tr) => tr.innerText.replace(/\\s+/g, ' ').trim())`;
const OVERFLOW = `[document.documentElement, ...document.querySelectorAll('header, nav, main, section, table, td')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.tagName + ' ' + String(e.scrollWidth) + '>' + String(e.clientWidth))`;

// The concurrent tests take their own expect: vitest counts the assertions of the shared one for the test that started last.
// Kept at this level for the rows' laid out width.
describe.concurrent('hub budget stops render, every window hidden', () => {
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

  it.for(SIZES)(
    'a closed origin reads session refused until a session save and a pause its time left, in the Stopped requests panel at $width, with no overflow and no console error',
    { timeout: TEST_TIMEOUT_MS },
    async (size, { expect: own }) => {
      const name = `budget-stops-${String(size.width)}x${String(size.height)}`;
      const browser = await openHubBrowser({
        url: `${world.base}#/run/budget`,
        ...size,
        beforeLoad: FAKE_STATUS,
      });
      // The PNGs are this file's product: no browser fails the run, never a skip that reads as done.
      if (browser.kind === 'no-browser') {
        throw new Error(
          `did not run: no Chromium-family browser at ${browser.searched.join(', ')}`,
        );
      }
      try {
        await seenIn(browser, { expression: PANEL, timeout: PAINT_MS }, (rows) => {
          expect(rows).toEqual([
            'Family Origin or track State Opens',
            'trade-data local-module-account session refused after a session save',
            'fetch agent paused in 25 min',
          ]);
        });
        expect(await browser.evaluate(OVERFLOW), name).toEqual([]);
        await browser.evaluate(
          `document.querySelector('table[aria-label="stopped requests"]').scrollIntoView({ block: 'center' })`,
        );
        await browser.screenshot(join(SHOTS, `${name}.png`));
        own(browser.consoleErrors(), name).toEqual([]);
      } finally {
        await browser.close();
      }
    },
  );
});
