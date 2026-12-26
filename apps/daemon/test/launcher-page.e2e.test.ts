// @layer e2e. The Configure page as a real process (S16 AC25): the bundle the vitest global setup builds serves /hub/launcher.html with the token once for a top-level load, and the page renders at 960x720 in a headless browser with no console error and one panel per settings section under the one that says what is missing.
// eslint-disable-next-line no-restricted-imports -- the test reads its own temp data folder's token and removes the folder
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  loadScaledMs,
  LOOPBACK_TIMEOUT_MS,
  loopbackFetch,
  slotPerTest,
} from '@exile-workbench/config/testing';
import { SettingsAnswerSchema, parseJsonText } from '@exile-workbench/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { titleOf } from '../hub/src/launcher/labels.ts';
import { ready, spawnBundleDaemon, type Daemon } from './spawned-daemon.ts';
import { openHubBrowser } from './hub-browser.ts';

const TEST_TIMEOUT_MS = loadScaledMs(60_000);
const RENDER_MS = 10_000;
const SIZE = { width: 960, height: 720 } as const;
// The panel titles the page shows: what a fresh folder still needs first, then each section as one Panel, its title the h2 of the panel's header.
const TITLES = `[...document.querySelectorAll('main section > header h2')].map((h) => h.textContent.trim())`;

const get = async (
  port: number,
  path: string,
  headers: Readonly<Record<string, string>>,
): Promise<{ readonly status: number; readonly text: string }> => {
  const response = await loopbackFetch(port, path, {
    signal: AbortSignal.timeout(LOOPBACK_TIMEOUT_MS),
    headers,
  });
  return { status: response.status, text: await response.text() };
};

const count = (text: string, part: string): number => text.split(part).length - 1;

describe('launcher page', () => {
  slotPerTest();
  const folders: string[] = [];
  const daemons: Daemon[] = [];
  afterEach(async () => {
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

  it(
    'the bundle daemon serves /hub/launcher.html with the token once as a top-level load, and it renders at 960x720 with zero console errors and one panel per section',
    async (context) => {
      const dataDir = await mkdtemp(join(tmpdir(), 'ew-launcher-e2e-'));
      folders.push(dataDir);
      const daemon = spawnBundleDaemon(dataDir);
      daemons.push(daemon);
      const port = await ready(daemon);
      const token = await readFile(join(dataDir, 'daemon-token'), 'ascii');

      const page = await get(port, '/hub/launcher.html', {
        'sec-fetch-site': 'none',
        'sec-fetch-dest': 'document',
      });
      expect(page.status).toBe(200);
      expect(count(page.text, `<meta name="ew-token" content="${token}">`)).toBe(1);
      const settings = await get(port, '/settings', { 'x-apt-token': token });
      expect(settings.status).toBe(200);
      const parsed = parseJsonText(settings.text);
      const sections = SettingsAnswerSchema.parse(parsed.ok ? parsed.value : null).sections.map(
        (section) => section.name,
      );
      // S39 R25: the screen reader's switches stand there since its key is wired.
      expect(sections).toContain('vision');

      const browser = await openHubBrowser({
        url: `http://127.0.0.1:${String(port)}/hub/launcher.html`,
        ...SIZE,
      });
      if (browser.kind === 'no-browser') {
        // eslint-disable-next-line vitest/no-disabled-tests -- AC25: no browser on the machine is 'did not run', a skip naming the paths searched, never a pass
        context.skip(`did not run: no Chromium-family browser at ${browser.searched.join(', ')}`);
        return;
      }
      try {
        await expect
          .poll(async () => browser.evaluate(TITLES), { timeout: RENDER_MS, interval: 100 })
          .toEqual(['To price items Exile Workbench needs', ...sections.map(titleOf)]);
        // D-S16-X11: a fresh data folder has no contact, so trade is off and the page reads no league list: no refused resource either.
        expect(browser.consoleErrors()).toEqual([]);
      } finally {
        await browser.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
