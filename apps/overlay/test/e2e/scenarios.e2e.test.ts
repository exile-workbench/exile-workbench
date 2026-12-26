// @layer e2e. The overlay's live behaviour without the game, every window hidden (headless): the host guard,
// the re-press rule, EE2's trade list adopting GGG's rate headers, the quick widget,
// the old-overlay notice. Each test starts the unpackaged overlay on the fake daemon and ends by proving the host
// stayed untouched.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createClock } from '../../src/adapters/clock.ts';
import {
  configChangedEvent,
  copyItemEvent,
  deliver,
  Panel,
  PANEL_VIEW,
  parsed,
} from './cdp-client.ts';
import { holderPids } from './home-cleanup.ts';
import { e2ePaths, START_MS, type OverlayRun, type Shot } from './overlay-app.ts';
import {
  expectDrawn,
  expectNothingShown,
  okResponse,
  priceDaemon,
  waitAsked,
  waitOk,
  overlayBuilt,
  overlayFor,
} from './scenario-support.ts';
import { ROWS, tradeRoutes, type FetchSeen } from './trade-fixtures.ts';
import { GAME_FOCUS_MARK } from './wrapper-main.ts';
const TEST_MS = loadScaledMs(150_000);
const PATHS = e2ePaths();
const E2E_OUT = PATHS.out;
const clock = createClock();
const RING = readFileSync(
  join(PATHS.repo, 'packages', 'game-data', 'test', 'fixtures', 'poe2', 'tfx', 'ring-rare.txt'),
  'utf8',
);
const OLD_OVERLAY_NOTICE =
  'the old APT Plus overlay is running: close it, then restart Exile Workbench';
const OLD_OVERLAY_LOG = 'old-overlay: APT Plus.exe runs, no hotkey registered';
const TASKLIST_WITH_APT =
  '"System Idle Process","0","Services","0","8 K"\r\n"APT Plus.exe","4242","Console","1","120,000 K"\r\n';
const TASKLIST_WITHOUT_APT = '"System Idle Process","0","Services","0","8 K"\r\n';
// EE2's default fetch limiter before any header (renderer common.ts RATE_LIMIT_RULES): 1 request per 5 s.
const DEFAULT_FETCH_WINDOW_MS = 5000;
const LIST_MS = 15_000;
/** The page drew what it was told and its next ask was answered: an ask of that drawing went out before it. */
const DRAWN =
  "new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))).then(() => fetch('/config')).then((r) => r.ok)";

const PriceBody = z.looseObject({ game: z.string(), itemText: z.string(), unit: z.string() });
const HostState = z.looseObject({ contents: z.string().nullable() });
const ConfigShape = z.looseObject({
  leagueId: z.string(),
  widgets: z.array(z.looseObject({ wmType: z.string() })),
});

const CLICK_SEARCH =
  "(() => { const b = [...document.querySelectorAll('button.btn')].find((x) => x.textContent.trim() === 'Search'); if (!b) return false; b.click(); return true; })()";
const LISTED_ROWS =
  "[...document.querySelectorAll('table.table-stripped tbody tr')].filter((tr) => tr.querySelector('td.text-transparent') === null).length";

/** Opens the price window on the ring, clicks Search and waits for the 20 rows. */
const runTradeList = async (
  overlay: OverlayRun,
  fetches: readonly FetchSeen[],
): Promise<{ readonly rows: number; readonly listMs: number; readonly before: Shot }> => {
  const cdp = overlay.cdp;
  await cdp.evaluate(deliver(copyItemEvent(RING)));
  await waitOk(cdp);
  const before = await overlay.capture('trade-list-before');
  const clicked = await vi.waitFor(
    async () => {
      const done = await cdp.evaluate(CLICK_SEARCH);
      expect(done).toBe(true);
      return done;
    },
    { timeout: START_MS, interval: 25 },
  );
  expect(clicked).toBe(true);
  const started = clock.monoMs();
  const rows = await vi.waitFor(
    async () => {
      const n = z.number().parse(await cdp.evaluate(LISTED_ROWS));
      expect(n).toBe(ROWS);
      return n;
    },
    { timeout: LIST_MS, interval: 25 },
  );
  expect(fetches.length).toBeGreaterThanOrEqual(2);
  return { rows, listMs: Math.round(clock.monoMs() - started), before };
};

// Kept at this level for APT's main and EE2's page over their real pipe: the presses, the limiter, the frames, the start.
describe.concurrent('overlay scenarios, every window hidden', () => {
  overlayBuilt();

  it(
    "the game window's focus and a Ctrl+wheel reach APT's real shortcut and key paths: every shortcut is refused and no key is sent",
    async (test) => {
      const { expect } = test;
      const fake = await priceDaemon(JSON.stringify(okResponse()));
      // The host's own list may hold APT Plus.exe, which rightly registers no hotkey (R28): the list is fixed.
      const run = await overlayFor(test, fake.daemon, { tasklist: TASKLIST_WITHOUT_APT });
      // Shortcuts.ts registers only once the host config arrived (the page mounted) and the game window has focus.
      await run.cdp.evaluate(`console.log(${JSON.stringify(GAME_FOCUS_MARK)})`);
      const audit = await vi.waitFor(
        async () => {
          const a = await run.audit();
          expect(a.shortcutsRefused.length).toBeGreaterThan(0);
          expect(a.wheels).toBe(1);
          return a;
        },
        { timeout: START_MS, interval: 25 },
      );
      expect(audit.keysRefused.length).toBeGreaterThan(0);
      expect(audit.shortcutsLive).toEqual([]);
      expect(audit.tasklistStubbed).toBe(1);
      // The cleanup's holder query finds the live Electron by its binary and home (its positive control).
      const holders = await holderPids(run.home, run.electronExe);
      expect(holders.ok && holders.value.length).toBeGreaterThan(0);
      process.stderr.write(`e2e evidence holders: ${JSON.stringify(holders)}\n`);
      process.stderr.write(
        `e2e evidence host-guard: shortcuts refused ${JSON.stringify(audit.shortcutsRefused)}, live ${JSON.stringify(audit.shortcutsLive)}, keys refused ${JSON.stringify(audit.keysRefused)}, title ${audit.attachTitles.join(',')}\n`,
      );
      // The game's focus makes APT show the overlay (OverlayVisibility.ts): the guard refused it, the window stayed hidden.
      await expectNothingShown(run, { refused: ['BrowserWindow.showInactive refused'] });
    },
    TEST_MS,
  );

  it(
    'copy-item twice on the same item asks /price twice, a settings re-render asks nothing more, a unit change asks again',
    async (test) => {
      const { expect } = test;
      const fake = await priceDaemon(JSON.stringify(okResponse()));
      const run = await overlayFor(test, fake.daemon);
      const cdp = run.cdp;
      // A blur makes EE2 save its config (OverlayWindow.vue), so main's /config then holds the text to re-send. The page
      // selects its league only once the list answered: a config saved before that, sent again, would close the window.
      const config = await vi.waitFor(
        async () => {
          await cdp.evaluate("window.dispatchEvent(new Event('blur'))");
          const state = HostState.parse(
            await cdp.evaluate("fetch('/config').then((r) => r.json())"),
          );
          return parsed(state.contents ?? '', ConfigShape, 'config with a league');
        },
        { timeout: START_MS, interval: 25 },
      );
      await cdp.evaluate(deliver(copyItemEvent(RING)));
      await waitAsked(cdp, fake.prices, 1);
      await waitOk(cdp);
      // The panel's auto-copy of the shown price (S6 R13, R31) reached main's in-memory clipboard, never the host's.
      await vi.waitFor(
        async () => {
          expect((await run.audit()).clipboardWrites).toContain('40 exalted');
        },
        { timeout: START_MS, interval: 25 },
      );
      await cdp.evaluate(deliver(copyItemEvent(RING)));
      await waitAsked(cdp, fake.prices, 2);
      await waitOk(cdp);

      // The price window stays open in the re-sent config: a closed window would ask nothing for another reason.
      const withWindow = (coreCurrency: string): string =>
        JSON.stringify({
          ...config,
          widgets: config.widgets.map((w) =>
            w.wmType === 'price-check' ? { ...w, wmWants: 'show', coreCurrency } : w,
          ),
        });
      await cdp.evaluate(deliver(configChangedEvent(withWindow('exalted'))));
      expect(await cdp.evaluate(DRAWN)).toBe(true);
      expect(fake.prices).toHaveLength(2);
      const stillOpen = Panel.parse(await cdp.evaluate(PANEL_VIEW));
      expect(stillOpen?.drawn).toBe(true);

      // The positive control: the same re-render with another unit reaches the panel and asks once, in chaos.
      await cdp.evaluate(deliver(configChangedEvent(withWindow('chaos'))));
      await vi.waitFor(
        () => {
          expect(fake.prices).toHaveLength(3);
        },
        { timeout: START_MS, interval: 25 },
      );
      const units = fake.prices.map((p) => parsed(p.body, PriceBody, 'price body').unit);
      expect(units).toEqual(['exalted', 'exalted', 'chaos']);
      process.stderr.write(`e2e evidence re-press: /price units ${JSON.stringify(units)}\n`);
      await expectNothingShown(run);
    },
    TEST_MS,
  );

  it(
    "EE2's trade list adopts GGG's rate headers: the second fetch follows the first at once and 20 rows show",
    async (test) => {
      const { expect } = test;
      const fetches: FetchSeen[] = [];
      const fake = await priceDaemon(
        JSON.stringify(okResponse()),
        tradeRoutes({ rateHeaders: true }, fetches),
      );
      const run = await overlayFor(test, fake.daemon);
      const list = await runTradeList(run, fetches);
      const gap = (fetches[1]?.at ?? 0) - (fetches[0]?.at ?? 0);
      // A wall-time bound on purpose: the gap is timed inside EE2 in a real Electron renderer, no clock the test can fake.
      expect(gap).toBeLessThan(DEFAULT_FETCH_WINDOW_MS / 2);
      const shot = await run.capture('trade-list');
      expectDrawn(shot);
      // A stale capture repeats the frame before Search: the list's frame differs from it.
      expect(shot.png.equals(list.before.png)).toBe(false);
      process.stderr.write(
        `e2e evidence trade-list: ${String(list.rows)} rows in ${String(list.listMs)} ms, fetch gap ${String(gap)} ms, ${String(fetches.length)} fetches, ${join(E2E_OUT, 'trade-list.png')}\n`,
      );
      await expectNothingShown(run);
    },
    TEST_MS,
  );

  it(
    'the control: without rate headers EE2 keeps its 1-per-5 s fetch limit, so the second fetch waits',
    async (test) => {
      const { expect } = test;
      const fetches: FetchSeen[] = [];
      const fake = await priceDaemon(
        JSON.stringify(okResponse()),
        tradeRoutes({ rateHeaders: false }, fetches),
      );
      const run = await overlayFor(test, fake.daemon);
      const list = await runTradeList(run, fetches);
      const gap = (fetches[1]?.at ?? 0) - (fetches[0]?.at ?? 0);
      expect(gap).toBeGreaterThanOrEqual(DEFAULT_FETCH_WINDOW_MS - 500);
      process.stderr.write(
        `e2e evidence trade-list control: ${String(list.rows)} rows, fetch gap ${String(gap)} ms without headers\n`,
      );
      await expectNothingShown(run);
    },
    TEST_MS,
  );

  it(
    'copy-item to price-suggest-quick opens the quick widget in its frame beside the panel side the press is on',
    async (test) => {
      const { expect } = test;
      const fake = await priceDaemon(JSON.stringify(okResponse()));
      const run = await overlayFor(test, fake.daemon);
      const cdp = run.cdp;
      const screen = z
        .object({ x: z.number(), width: z.number(), panel: z.number() })
        .parse(
          await cdp.evaluate(
            '({ x: window.screenX, width: window.innerWidth, panel: window.innerHeight * 986 / 1600 })',
          ),
        );
      const QUICK_VIEW =
        "(() => { const q = document.querySelector('.ew-quick'); if (q === null || !q.checkVisibility()) return null; const r = q.getBoundingClientRect(); const s = getComputedStyle(q); return { left: r.left, right: r.right, width: r.width, background: s.backgroundColor, classes: q.className, text: q.textContent }; })()";
      const QuickView = z
        .object({
          left: z.number(),
          right: z.number(),
          width: z.number(),
          background: z.string(),
          classes: z.string(),
          text: z.string(),
        })
        .nullable();
      const sides = [
        { name: 'quick-left', x: screen.x + 10 },
        { name: 'quick-right', x: screen.x + screen.width - 10 },
      ] as const;
      const seen: Record<string, unknown> = {};
      for (const side of sides) {
        const asked = fake.prices.length;
        await cdp.evaluate(
          deliver(copyItemEvent(RING, { target: 'price-suggest-quick', x: side.x, y: 300 })),
        );
        const view = await vi.waitFor(
          async () => {
            const v = QuickView.parse(await cdp.evaluate(QUICK_VIEW));
            expect(v?.text).toContain('40');
            return v;
          },
          { timeout: START_MS, interval: 25 },
        );
        expect(fake.prices).toHaveLength(asked + 1);
        expect(view?.classes).toContain('widget-default-style');
        expect(view?.background).not.toBe('rgba(0, 0, 0, 0)');
        // The price window's panel is not what drew it: only the quick widget is open.
        expect(view?.width).toBeGreaterThan(0);
        if (side.name === 'quick-left') {
          expect(Math.abs((view?.left ?? 0) - screen.panel)).toBeLessThan(16);
        } else {
          expect(Math.abs((view?.right ?? 0) - (screen.width - screen.panel))).toBeLessThan(16);
        }
        expectDrawn(await run.capture(side.name));
        seen[side.name] = view;
      }
      process.stderr.write(
        `e2e evidence quick: panel width ${String(screen.panel)}, window ${String(screen.width)}, views ${JSON.stringify(seen)}, ${join(E2E_OUT, 'quick-left.png')} ${join(E2E_OUT, 'quick-right.png')}\n`,
      );
      await expectNothingShown(run);
    },
    TEST_MS,
  );

  it(
    'with APT Plus.exe in the process list the notice is raised (intercepted, never shown) and no shortcut is registered',
    async (test) => {
      const { expect } = test;
      const fake = await priceDaemon(JSON.stringify(okResponse()));
      const run = await overlayFor(test, fake.daemon, { tasklist: TASKLIST_WITH_APT });
      const audit = await vi.waitFor(
        async () => {
          const a = await run.audit();
          expect(a.notices).toContain(OLD_OVERLAY_NOTICE);
          return a;
        },
        { timeout: START_MS, interval: 25 },
      );
      expect(audit.tasklistStubbed).toBe(1);
      await vi.waitFor(
        () => {
          expect(run.mainLog()).toContain(OLD_OVERLAY_LOG);
        },
        { timeout: START_MS, interval: 25 },
      );
      // The game's focus and a Ctrl+wheel, as in the host-guard test where APT asks for its hotkeys and a key press:
      // with the old overlay running, Shortcuts got none (main.ts R28), so nothing is asked for.
      await run.cdp.evaluate(`console.log(${JSON.stringify(GAME_FOCUS_MARK)})`);
      const after = await vi.waitFor(
        async () => {
          const now = await run.audit();
          expect(now.wheels).toBe(1);
          return now;
        },
        { timeout: START_MS, interval: 25 },
      );
      expect(after.shortcutsRefused).toEqual([]);
      expect(after.keysRefused).toEqual([]);
      process.stderr.write(
        `e2e evidence old-overlay: notices ${JSON.stringify(audit.notices)}, shortcuts asked ${JSON.stringify(after.shortcutsRefused)}, keys asked ${JSON.stringify(after.keysRefused)}, log line found\n`,
      );
      await expectNothingShown(run, { refused: ['BrowserWindow.showInactive refused'] });
    },
    TEST_MS,
  );
});
