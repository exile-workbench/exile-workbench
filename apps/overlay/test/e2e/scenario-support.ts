// The scenario e2e's shared steps: the fake daemon with the price route and EE2's trade data, the ok answer fixture,
// the wait for the panel's ok view, an overlay per test of either game, and the two closing checks (the host stayed
// untouched, a capture is drawn).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { slotPerTest, testRunId } from '@exile-workbench/config/testing';
import { beforeAll, expect, vi, type TestContext } from 'vitest';
import { z } from 'zod';
import { createClock } from '../../src/adapters/clock.ts';
import {
  startFakeDaemon,
  type FakeDaemon,
  type FakeHandler,
  type FakeRequest,
} from '../fake-daemon.ts';
import { PAGE_STATE, Panel, PANEL_VIEW, parsed, type Cdp } from './cdp-client.ts';
import {
  BUILD_MS,
  buildOverlay,
  CLEANUP_MS,
  e2ePaths,
  launchOverlay,
  START_MS,
  type E2eGame,
  type OverlayRun,
  type Shot,
} from './overlay-app.ts';
import { E2E_TITLE_PREFIX, PAGE_SIZE_MARK, type Audit } from './wrapper-main.ts';

const PRICE_ROUTE = 'POST /price';
const PAGE_ANSWER_MS = 5000;
// A drawn page differs from its background on far more than 1 % of its pixels; a blank capture differs on none.
const DRAWN_SHARE = 0.01;

const PageCases = z.object({
  cases: z.object({ ringExalted: z.object({ response: z.looseObject({}) }) }),
});

/** The S4 contract's ok answer for ring-rare.txt (40 exalted). */
export const okResponse = (): Record<string, unknown> => {
  const text = readFileSync(
    join(
      e2ePaths().repo,
      'packages',
      'contracts',
      'fixtures',
      'price',
      'page-price-item-poe2.json',
    ),
    'utf8',
  );
  return parsed(text, PageCases, 'page-price-item-poe2').cases.ringExalted.response;
};

// The trade data EE2 loads through main's /proxy (apt/0002 -> daemon /trade2/*): empty lists and the fixture's league.
const FIXED_ROUTES = [
  ['GET /status', '{"protocol":1,"ready":true}'],
  ['GET /trade2/data/items', '{"result":[]}'],
  ['GET /trade2/data/stats', '{"result":[]}'],
  [
    'GET /trade2/data/leagues',
    '{"result":[{"id":"Standard","text":"Standard"},{"id":"Hardcore","text":"Hardcore"},{"id":"Forbidden Rites","text":"Forbidden Rites"}]}',
  ],
  ['POST /game/presence', '{"ok":true}'],
] as const;

const fixedRoutes = (): Record<string, FakeHandler> =>
  Object.fromEntries(FIXED_ROUTES.map(([route, body]) => [route, () => ({ status: 200, body })]));

/** A fake daemon that answers /price with `body` and keeps each ask. */
export const priceDaemon = async (
  body: string,
  extra: Readonly<Record<string, FakeHandler>> = {},
): Promise<{ readonly daemon: FakeDaemon; readonly prices: FakeRequest[] }> => {
  const prices: FakeRequest[] = [];
  const daemon = await startFakeDaemon({
    ...fixedRoutes(),
    [PRICE_ROUTE]: (request) => {
      prices.push(request);
      return { status: 200, body };
    },
    ...extra,
  });
  return { daemon, prices };
};

// What APT's renderer asks of the daemon at its start.
const LEAGUES_ROUTE = 'GET /trade/data/leagues';
const NINJA_ROUTE = 'GET /ninja/poe1/dense';
const LEAGUES =
  '[{"id":"Standard","realm":"pc","rules":[]},{"id":"Mercenaries","realm":"pc","rules":[]}]';

/** The test an overlay runs for: it takes the cleanup, so tests side by side each end their own. */
export type RunningTest = Pick<TestContext, 'onTestFinished'>;

/** Called in a describe: builds the overlay once before its tests, each of which holds a slot of the run. */
export const overlayBuilt = (): void => {
  slotPerTest();
  beforeAll(async () => {
    expect(await buildOverlay(testRunId())).toBe(0);
  }, BUILD_MS);
};

/** Starts the overlay on `daemon` for one test, which ends both after its body. */
export const overlayFor = async (
  test: RunningTest,
  daemon: FakeDaemon,
  opts?: Parameters<typeof launchOverlay>[1],
): Promise<OverlayRun> => {
  test.onTestFinished(daemon.close, CLEANUP_MS);
  const run = await launchOverlay(daemon, opts);
  // Before the daemon's: the hooks run last in, first out.
  test.onTestFinished(run.stop, CLEANUP_MS);
  return run;
};

/**
 * Called in a describe: builds the overlay once and hands back the start of one in either game for one test, its daemon
 * answering /price with `body` and the test's own routes with `extra`.
 */
export const overlayPerTest = (): ((
  run: { readonly test: RunningTest; readonly game: E2eGame; readonly pageScript?: string },
  body: string,
  extra?: Readonly<Record<string, FakeHandler>>,
) => Promise<OverlayRun>) => {
  overlayBuilt();
  return async ({ test, ...opts }, body, extra = {}) => {
    const { daemon } = await priceDaemon(body, {
      [LEAGUES_ROUTE]: () => ({ status: 200, body: LEAGUES }),
      [NINJA_ROUTE]: () => ({ status: 200, body: '{"lines":[]}' }),
      ...extra,
    });
    return overlayFor(test, daemon, opts);
  };
};
/** Waits for the `times`th ask of a price; one that never came fails with what the page was showing. */
export const waitAsked = async (
  cdp: Cdp,
  prices: readonly FakeRequest[],
  times: number,
): Promise<void> => {
  const isAsked = await vi
    .waitFor(
      () => {
        expect(prices).toHaveLength(times);
      },
      { timeout: START_MS, interval: 25 },
    )
    .then(
      () => true,
      () => false,
    );
  if (!isAsked) {
    // A page that hangs or is gone is said so: the count is what must be told.
    const page = await Promise.race([
      cdp
        .evaluate(`({ ...${PAGE_STATE}, text: document.body.innerText })`)
        .catch((e: unknown) => String(e)),
      createClock()
        .wait(PAGE_ANSWER_MS)
        .then(() => 'the page did not answer'),
    ]);
    throw new Error(
      `/price was asked ${String(prices.length)} times, not ${String(times)}; the page: ${JSON.stringify(page).slice(0, 1500)}`,
    );
  }
};

/** Reads the page by `expression` until what it shows passes `check`, and returns that. */
export const waitShown = async <T>(
  cdp: Cdp,
  { expression, schema }: { readonly expression: string; readonly schema: z.ZodType<T> },
  check: (shown: T) => void,
): Promise<T> =>
  vi.waitFor(
    async () => {
      const shown = schema.parse(await cdp.evaluate(expression));
      check(shown);
      return shown;
    },
    { timeout: START_MS, interval: 25 },
  );

/** Waits for the price panel's ok view and returns it. */
export const waitOk = async (cdp: Cdp): Promise<z.infer<typeof Panel>> =>
  waitShown(cdp, { expression: PANEL_VIEW, schema: Panel }, (view) => {
    expect(view?.classes).toContain('ew-view-ok');
  });

/** The user's screen at each scale of Windows; 225 % is the window 480 px high. */
export const SCALES = [
  { scale: 100, width: 1920, height: 1080 },
  { scale: 150, width: 1280, height: 720 },
  { scale: 225, width: 853, height: 480 },
] as const;

export const toScale = async (
  cdp: Cdp,
  { scale, width, height }: (typeof SCALES)[number],
): Promise<void> => {
  const deviceScaleFactor = scale / 100;
  const metrics = { width, height, deviceScaleFactor, mobile: false };
  await cdp.send('Emulation.setDeviceMetricsOverride', metrics);
};

const OverlayManifest = z.object({ version: z.string() });

/** APT's tray code ran, against the stub only: one tray, its icon loaded, named with the root package.json's version (S38 R4), no real tray called, nothing opened on the host. */
export const expectStubbedTray = (
  audit: Pick<Audit, 'trays' | 'realTrayCalls' | 'externalOpened'>,
  game: E2eGame = 'poe2',
): void => {
  const manifest = readFileSync(join(e2ePaths().overlay, '..', '..', 'package.json'), 'utf8');
  const title = `Exile Workbench v${parsed(manifest, OverlayManifest, 'the root package.json').version}`;
  expect(audit.realTrayCalls).toBe(0);
  expect(audit.trays).toEqual([
    {
      imageEmpty: false,
      tooltip: title,
      // S16 R11 (patch apt/0006): the launcher's two items right after the title and separator.
      menu: [
        title,
        '-',
        'Configure Exile Workbench...',
        'Open Hub',
        // S24 R10 (patch apt/0006): the switch to the other game's overlay.
        game === 'poe1' ? 'Switch to PoE2' : 'Switch to PoE1',
        'Settings/League',
        'Open in Browser',
        '-',
        'Open config folder',
        'Quit',
      ],
    },
  ]);
  expect(audit.externalOpened).toEqual([]);
};

/**
 * The host stayed untouched: no window visible or focused now, no show or focus ever attempted, no global shortcut
 * live, no tray icon or browser opened, and the overlay tracked only the e2e's own window title.
 */
export const expectNothingShown = async (
  run: OverlayRun,
  opts: {
    /** Calls the guard refused that the test itself provoked: the only violations allowed. */
    readonly refused?: readonly string[];
    /** The profile the start runs when its flag named none (the tray's switch line follows it). */
    readonly game?: E2eGame;
  } = {},
): Promise<void> => {
  // The overlay tracks a window only after its check for the old overlay, which a busy PC answers late.
  const audit = await vi.waitFor(
    async () => {
      const now = await run.audit();
      expect(now.attachTitles.length).toBeGreaterThan(0);
      return now;
    },
    { timeout: START_MS, interval: 25 },
  );
  expect(audit.windows.length).toBeGreaterThan(0);
  expect(audit.windows.every((w) => !w.visible && !w.focused)).toBe(true);
  expect(audit.focusedWindow).toBe(false);
  expect(audit.violations.filter((v) => !(opts.refused ?? []).includes(v))).toEqual([]);
  expect(audit.shortcutsLive).toEqual([]);
  expect(audit.attachTitles.every((t) => t.startsWith(E2E_TITLE_PREFIX))).toBe(true);
  expectStubbedTray(audit, opts.game ?? run.game ?? 'poe2');
  process.stderr.write(
    `e2e evidence: ${String(audit.windows.length)} windows, all hidden and unfocused, violations ${JSON.stringify(audit.violations)}, live shortcuts 0, tracked title ${audit.attachTitles[0] ?? ''}\n`,
  );
};

/** The smallest game window, 1280 by 720. */
export const toLowWindow = async (cdp: Cdp): Promise<void> => {
  await cdp.evaluate(`console.log('${PAGE_SIZE_MARK}1280x720x1')`);
  await vi.waitFor(
    async () => {
      expect(await cdp.evaluate('innerHeight < 800')).toBe(true);
    },
    { timeout: START_MS, interval: 25 },
  );
};

/** A capture shows a drawn page, not a blank frame. */
export const expectDrawn = (shot: Shot): void => {
  expect(shot.png.subarray(1, 4).toString('latin1')).toBe('PNG');
  expect(shot.drawn / shot.pixels).toBeGreaterThan(DRAWN_SHARE);
};

const ITEMS = 'packages/game-data/test/fixtures';

/** A rare item and a currency of each game as repo paths, the routes its trade window asks and a league list it can read. */
export const GAMES = [
  {
    game: 'poe2',
    file: `${ITEMS}/poe2/tfx/ring-rare.txt`,
    name: 'Rune Loop',
    currency: `${ITEMS}/poe2/tfx/exchange-currency-alchemy.txt`,
    search: 'POST /trade2/search/*',
    fetch: 'GET /trade2/fetch/*',
    exchange: 'POST /trade2/exchange/*',
    leagues: 'GET /trade2/data/leagues',
    list: '{"result":[{"id":"Standard","text":"Standard"}]}',
  },
  {
    game: 'poe1',
    file: `${ITEMS}/poe1/items/11-rare.txt`,
    name: 'Dread Stride',
    currency: `${ITEMS}/poe1/items/01-chaos-orb-stack.txt`,
    search: 'POST /trade/search/*',
    fetch: 'GET /trade/fetch/*',
    exchange: 'POST /trade/exchange/*',
    leagues: 'GET /trade/data/leagues',
    list: '[{"id":"Standard","realm":"pc","rules":[]}]',
  },
] as const;

const KEYS = { Tab: { code: 9 }, Enter: { code: 13, text: '\r' } } as const;

/** A key press in the page by the DevTools protocol; no real key is pressed. */
export const pressKey = async (cdp: Cdp, key: keyof typeof KEYS): Promise<void> => {
  const { code, ...text } = KEYS[key];
  const event = { key, code: key, windowsVirtualKeyCode: code };
  await cdp.send('Input.dispatchKeyEvent', {
    type: 'text' in text ? 'keyDown' : 'rawKeyDown',
    ...event,
    ...text,
  });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
};
