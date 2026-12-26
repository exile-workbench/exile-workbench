// @layer e2e. S33 R13, R18 in a real Chrome: on the recorded poe.ninja PoE1 economy page, where the extension holds no host permission (so Chrome leaves the sender's tab.url empty), a trusted click on Create Filter sends ninja-prices and the worker answers it: the modal shows the worker's reason, never "no response". S33 R15, R16, AC14 in a real Chrome: a selection whose regex exceeds the stash search field splits into numbered parts, each within the field, with the raise-the-floor action, and Copy puts the shown part on the clipboard.
import { loadScaledMs, readFixture, slotPerTest } from '@exile-workbench/config/testing';
import { parseJsonText } from '@exile-workbench/contracts';
import type { CDPSession, Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FIELD_LENGTH } from '../../src/lib/stash-regex/game-search.ts';
import { field, list, num, str } from '../golden-builds.ts';
import { accessibleText, axRows, type AxRow } from '../harness/ax-text.ts';
import { builtExtension } from '../harness/build.ts';
import { withTempDaemon } from '../harness/daemon.ts';
import { withExtension } from '../harness/launch.ts';
import { startTlsServer, type TlsServer } from '../harness/tls-server.ts';

const NINJA_HOST = 'poe.ninja';
const PAGE_PATH = '/poe1/economy/covens/currency';
const TEST_MS = loadScaledMs(60_000);
const STEP_MS = 15_000;
const SETUP_MS = loadScaledMs(30_000);
// The worker's answer with no program paired (lib/ninja/prices.ts UNAVAILABLE_TEXT['unpaired']: a fresh profile) and the page's text for a message the worker never answered.
const UNPAIRED_TEXT = 'Prices and stash filters come from the Exile Workbench program';
const NO_ANSWER_TEXT = 'no response, click again';
// The page's league (its URL slug) as the daemon names it.
const DAEMON_LEAGUE = 'Covens';
const SPLIT_HEAD = /^(\d+) searches: this selection does not fit one paste of the stash field\.$/u;

type Run = { extensionDir: string; ninja: TlsServer | null };
// The run's built extension and its poe.ninja stand-in, set once in beforeAll.
const newRun = (): Run => ({ extensionDir: '', ninja: null });
const run = newRun();

beforeAll(async () => {
  run.extensionDir = await builtExtension();
  run.ninja = await startTlsServer(
    [
      {
        method: 'GET',
        path: PAGE_PATH,
        answer: {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
          body: `<!doctype html><html><head><meta charset="utf-8"><title>poe.ninja</title></head><body>${readFixture('apps/browser-ext/test/fixtures/ninja/page-poe1-economy.html')}</body></html>`,
        },
      },
    ],
    NINJA_HOST,
  );
}, SETUP_MS);

afterAll(async () => {
  await run.ninja?.close();
});

const ninjaPort = (): number => {
  if (run.ninja === null) {
    throw new Error('the poe.ninja stand-in did not start: see beforeAll');
  }
  return run.ninja.port;
};

const openModal = async (page: Page): Promise<void> => {
  const host = page.locator('[data-ew-ninja-button]');
  await host.waitFor({ timeout: STEP_MS });
  await host.click();
};

/**
 * The daemon's dense body for the Currency tab, larger than the recorded dense fixture's three Currency lines: the
 * recorded poe.ninja Currency exchange overview (fixtures/ninja/currency.json, 102 items with their recorded chaos
 * values, `primary` chaos) put into the dense shape (packages/contracts/fixtures/ninja-poe1/dense-overview.json).
 */
const longCurrencyDense = (): string => {
  const parsed = parseJsonText(readFixture('apps/browser-ext/test/fixtures/ninja/currency.json'));
  const overview = parsed.ok ? parsed.value : null;
  const names = new Map(
    list(field(overview, 'items')).map((i) => [str(field(i, 'id')), str(field(i, 'name'))]),
  );
  const lines = list(field(overview, 'lines')).map((l) => ({
    name: names.get(str(field(l, 'id'))) ?? str(field(l, 'id')),
    chaos: num(field(l, 'primaryValue')),
  }));
  return JSON.stringify({ itemOverviews: [{ type: 'Currency', lines }] });
};

// The modal's dialog sits in a closed shadow root: the accessibility tree reaches it as a screen reader does, the page
// cannot. Each node is read by its role and name; its DOM node (backendNodeId) only to click or scroll it.
const callOn = async (cdp: CDPSession, backendNodeId: number, fn: string): Promise<unknown> => {
  const { object } = await cdp.send('DOM.resolveNode', { backendNodeId });
  const answer = await cdp.send('Runtime.callFunctionOn', {
    objectId: object.objectId ?? '',
    functionDeclaration: fn,
    returnByValue: true,
  });
  return answer.result.value;
};

// Whether the node lies whole inside the page's viewport.
const onScreen = async (cdp: CDPSession, row: AxRow | undefined): Promise<boolean> =>
  (await callOn(
    cdp,
    row?.backendNodeId ?? 0,
    'function () { const b = this.getBoundingClientRect(); return b.top >= 0 && b.bottom <= window.innerHeight; }',
  )) === true;

// A trusted click at the node's centre: the clipboard write needs the click's user activation.
const clickRow = async (page: Page, cdp: CDPSession, row: AxRow | undefined): Promise<void> => {
  const { model } = await cdp.send('DOM.getBoxModel', { backendNodeId: row?.backendNodeId ?? 0 });
  const [x1 = 0, y1 = 0, , , x3 = 0, y3 = 0] = model.content;
  await page.mouse.click((x1 + x3) / 2, (y1 + y3) / 2);
};

const byRole = (rows: readonly AxRow[], role: string, name: string): AxRow | undefined =>
  rows.find((r) => r.role === role && r.name === name);

const splitHead = (rows: readonly AxRow[]): string =>
  rows.find((r) => r.role === 'StaticText' && SPLIT_HEAD.test(r.name))?.name ?? '';

type Part = { readonly name: string; readonly size: string; readonly pattern: string };

// Each part is a group named "Part k of N"; inside it, its length label and its pattern (role code).
const partsOf = (rows: readonly AxRow[]): readonly Part[] =>
  rows
    .filter((r) => r.role === 'group' && /^Part \d+ of \d+$/u.test(r.name))
    .map(({ name }) => {
      const inside = rows.filter((r) => r.groups.includes(name));
      return {
        name,
        size:
          inside.find((r) => r.role === 'StaticText' && / characters$/u.test(r.name))?.name ?? '',
        pattern: inside.find((r) => r.role === 'code')?.text ?? '',
      };
    });
describe('poe.ninja page', () => {
  slotPerTest();
  it(
    'a trusted click on Create Filter on the recorded PoE1 economy page is answered by the worker (what needs the program), not left without an answer',
    async () => {
      await withExtension(
        { extensionDir: run.extensionDir, hostMap: { [NINJA_HOST]: ninjaPort() } },
        async ({ context }) => {
          const page = await context.newPage();
          await page.goto(`https://${NINJA_HOST}${PAGE_PATH}`);
          const cdp = await context.newCDPSession(page);
          await openModal(page);

          await expect
            .poll(async () => accessibleText(cdp), { timeout: STEP_MS })
            .toContain(UNPAIRED_TEXT);
          expect(await accessibleText(cdp)).not.toContain(NO_ANSWER_TEXT);
        },
      );
    },
    TEST_MS,
  );

  it(
    "on the Currency tab priced from the daemon's dense pass (102 recorded items, floor 0), a regex past the stash field shows N searches with N numbered parts, each within the field and named by its length, the raise-the-floor action, and Copy part 1 puts part 1's shown pattern on the clipboard; scrolled to the last part at 1280x720 and at 480x720, the last pattern and Close are both on screen",
    async () => {
      await withTempDaemon(async (daemon) => {
        await withExtension(
          {
            extensionDir: run.extensionDir,
            hostMap: { [NINJA_HOST]: ninjaPort() },
            ownPorts: [daemon.port],
          },
          async ({ context, extensionId }) => {
            const origin = `http://127.0.0.1:${String(daemon.port)}`;
            const dense = longCurrencyDense();
            await context.route(`${origin}/ninja/**`, async (route) => {
              await route.fulfill({ status: 200, contentType: 'application/json', body: dense });
            });
            await context.grantPermissions(['clipboard-read', 'clipboard-write'], {
              origin: `https://${NINJA_HOST}`,
            });
            const popup = await context.newPage();
            // A page of the extension that is no popup: an open popup reads the daemon's leagues over the stored ones.
            await popup.goto(`chrome-extension://${extensionId}/manifest.json`);
            const local = {
              'ew.pairing': { origin, token: daemon.token },
              'ew.leagues': { poe1: DAEMON_LEAGUE, poe2: '' },
            };
            const choices = { minChaos: 0, maxChaos: null, unit: 'chaos', avoid: 'tab' };
            await popup.evaluate(
              `Promise.all([chrome.storage.local.set(${JSON.stringify(local)}), chrome.storage.sync.set({ 'ew.ninjaFilter': ${JSON.stringify(choices)} })])`,
            );
            const page = await context.newPage();
            await page.goto(`https://${NINJA_HOST}${PAGE_PATH}`);
            const cdp = await context.newCDPSession(page);
            await openModal(page);

            await expect
              .poll(async () => splitHead(await axRows(cdp)), { timeout: STEP_MS })
              .toMatch(SPLIT_HEAD);
            const rows = await axRows(cdp);
            const count = Number(SPLIT_HEAD.exec(splitHead(rows))?.[1]);
            expect(count).toBeGreaterThan(1);
            const parts = partsOf(rows);
            expect(parts.map((p) => p.name)).toEqual(
              Array.from({ length: count }, (_, i) => `Part ${String(i + 1)} of ${String(count)}`),
            );
            for (const part of parts) {
              expect(part.size).toBe(`${String(part.pattern.length)} characters`);
              expect(part.pattern.length).toBeLessThanOrEqual(FIELD_LENGTH);
            }
            expect(rows.filter((r) => r.role === 'button').map((r) => r.name)).toContainEqual(
              expect.stringMatching(/^Raise the floor to \S+ chaos to fit one paste$/u),
            );

            const copyFirst = byRole(rows, 'button', 'Copy part 1');
            expect(copyFirst?.groups.at(-1)).toBe('Part 1 of 2');
            await clickRow(page, cdp, copyFirst);
            const statuses = async () =>
              (await axRows(cdp))
                .filter((r) => r.role === 'status' && r.groups.length > 0)
                .map((r) => `${r.groups.at(-1) ?? ''}: ${r.text}`);
            await expect
              .poll(statuses, { timeout: STEP_MS })
              .toEqual(parts.map((p, i) => `${p.name}: ${i === 0 ? 'Copied' : ''}`));
            expect(await page.evaluate(async () => navigator.clipboard.readText())).toBe(
              parts[0]?.pattern,
            );

            // A long result scrolls inside the dialog; Close stays on screen while the last part is in view.
            for (const size of [
              { width: 1280, height: 720 },
              { width: 480, height: 720 },
            ]) {
              await page.setViewportSize(size);
              const now = await axRows(cdp);
              const lastCode = now.findLast((r) => r.role === 'code' && r.groups.length > 0);
              await callOn(
                cdp,
                lastCode?.backendNodeId ?? 0,
                "function () { this.scrollIntoView({ block: 'end' }); }",
              );
              expect(await onScreen(cdp, lastCode)).toBe(true);
              const close = byRole(now, 'button', 'Close');
              expect({ size, closeOnScreen: await onScreen(cdp, close) }).toEqual({
                size,
                closeOnScreen: true,
              });
            }
          },
        );
      });
    },
    TEST_MS,
  );
});
