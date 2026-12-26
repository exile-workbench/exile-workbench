// @layer e2e. S31 AC1, R1: the Hub's PoE1 data in a real browser: the built daemon over a fresh folder and over a seeded one, every screen S31 changes at the user's sizes and a narrow one, headless on a temp profile.
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadScaledMs, readFixture, slotPerTest } from '@exile-workbench/config/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openHubBrowser, seenIn, type HubBrowser } from './hub-browser.ts';
import { OWN_ACCOUNT, seedHub } from './hub-poe1-seed.ts';
import { POE1_LEAGUE, POE2_LEAGUE } from './hub-seed-kit.ts';
import { localDaemons } from './local-daemon.ts';
import { ready, spawnBundleDaemon, type Daemon } from './spawned-daemon.ts';

type Game = 'poe1' | 'poe2';
/** `error`: the filled daemon behind a page whose data reads are answered 503. */
type State = 'empty' | 'filled' | 'error';
type Size = { readonly width: number; readonly height: number };

// Two daemons, three sizes each, every screen under both games.
const TEST_TIMEOUT_MS = loadScaledMs(180_000);
const PAINT_MS = 15_000;
const SIZES: readonly Size[] = [
  { width: 2560, height: 1440 },
  { width: 1920, height: 1080 },
  { width: 1280, height: 800 },
] as const;
// The checkpoint reads the screenshots here after the run (D-S31P-5): kept, overwritten per run.
const LEAGUES = { poe1: POE1_LEAGUE, poe2: POE2_LEAGUE } as const;
const SHOTS = join(tmpdir(), 'ew-hub-render-poe1');

const REFUSED = 'PoE1 store unavailable';
/** Each screen's route and the text that says its read is painted. */
const SCREENS = [
  {
    id: 'my-market',
    section: 'sell',
    filled: { poe1: 'Headhunter', poe2: 'Astramentis' },
    empty: 'no PoE1 listing tracked',
  },
  {
    id: 'sales',
    section: 'sell',
    filled: { poe1: 'Dusk Trail', poe2: 'Gale Band' },
    empty: 'no sales in the last 30 days',
  },
  {
    id: 'stash',
    section: 'wealth',
    filled: { poe1: 'Tab 60', poe2: '' },
    empty: 'no stash snapshot yet',
  },
  {
    id: 'snapshots',
    section: 'wealth',
    filled: { poe1: '+9,100 chaos', poe2: '' },
    empty: 'no stash snapshot yet',
  },
  {
    id: 'economy',
    section: 'market',
    filled: { poe1: 'Mirror of Kalandra', poe2: 'Fracturing Orb' },
    empty: 'no poe.ninja pass is stored for Mercenaries yet',
  },
  {
    id: 'budget',
    section: 'run',
    filled: { poe1: 'Other identities', poe2: 'Other identities' },
    empty: 'Background searches',
  },
] as const;
type Screen = (typeof SCREENS)[number];
/** What a filled screen is pressed into first: every listing, the diff of the newest two snapshots. */
const PRESSES: Readonly<Partial<Record<Screen['id'], { css: string; nth: readonly number[] }>>> = {
  'my-market': { css: '[aria-label="triage"] button', nth: [6] },
  snapshots: { css: 'button.grid[aria-pressed]', nth: [0, 1] },
} as const;
/** The error state is PoE1's own store down. */
const GAMES: Readonly<Record<State, readonly Game[]>> = {
  empty: ['poe1', 'poe2'],
  filled: ['poe1', 'poe2'],
  error: ['poe1'],
} as const;
const POE1_ONLY: readonly string[] = ['stash', 'snapshots'] as const;
/** The seed's rows: none paints under the other game. */
const SEEDED = {
  poe1: ['Headhunter', 'Dusk Trail', 'Maps and fragments', 'Mirror of Kalandra'],
  poe2: ['Astramentis', 'Gale Band', 'Fracturing Orb'],
} as const;
const TEXT = `document.body.innerText`;
const HEADER = `document.querySelector('header').innerText`;
// The page, its column, every panel, table and grid fit their width.
const OVERFLOW = `[document.documentElement, ...document.querySelectorAll('header, nav, section, section table, section .grid')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.tagName + ' ' + e.className + ' ' + e.scrollWidth + '>' + e.clientWidth)`;
// The page is dark only: a native control or scrollbar of a light scheme shows.
const LIGHT_SCHEMES = `[document.documentElement, ...document.querySelectorAll('.overflow-y-auto')].map((e) => getComputedStyle(e).colorScheme).filter((scheme) => scheme !== 'dark')`;
// A list's head sits over its scroll box: each column ends where the rows' column ends, the scrollbar's width aside.
const MISALIGNED = `[...document.querySelectorAll('.overflow-y-auto')].filter((box) => box.scrollHeight > box.clientHeight).flatMap((box) => {
  const head = box.previousElementSibling ?? box.parentElement.previousElementSibling;
  const row = box.querySelector('.grid');
  return [...row.children].map((cell, i) => head.children[i].textContent.trim() + ' ' + String(head.children[i].getBoundingClientRect().right - cell.getBoundingClientRect().right)).filter((text) => Math.abs(Number(text.split(' ').at(-1))) > 1);
})`;
const SCROLLING = `[...document.querySelectorAll('.overflow-y-auto')].filter((box) => box.scrollHeight > box.clientHeight).length`;
const LISTS: readonly string[] = ['my-market', 'sales', 'economy', 'snapshots'] as const;
const ECONOMY_PATHS = `performance.getEntriesByType('resource').map((e) => e.name).filter((n) => n.includes('/hub/data/economy/lines'))`;

const markerOf = (screen: Screen, game: Game, state: State): string => {
  if (game === 'poe2' && POE1_ONLY.includes(screen.id)) {
    return 'serves PoE1 only';
  }
  if (state === 'error') {
    return REFUSED;
  }
  if (state === 'filled') {
    return screen.filled[game];
  }
  // PoE2's empty text is named for PoE2 alone (D9).
  return game === 'poe1'
    ? screen.empty
    : screen.empty.replace('PoE1', 'PoE2').replace(POE1_LEAGUE, POE2_LEAGUE);
};

// The page's reads of the daemon's other identities are the recorded three, and in the error state every data read is refused: the bank of a daemon with no trade holds one identity, and no store fails on demand.
const answersOf = (state: State): string => {
  const identities = readFixture('packages/contracts/fixtures/bank/identities-three.json');
  const refused = JSON.stringify({ code: 'internal_error', message: REFUSED });
  return `(() => {
    const real = window.fetch;
    const json = (body, status) => Promise.resolve(new Response(body, { status, headers: { 'content-type': 'application/json' } }));
    window.fetch = (url, init) => {
      const path = String(url);
      if (${String(state === 'error')} && /my-market|\\/sales|\\/stash\\/|economy\\/lines|bank\\/identities/.test(path)) return json(${JSON.stringify(refused)}, 503);
      return path.includes('/bank/identities') && ${String(state === 'filled')} ? json(${JSON.stringify(identities)}, 200) : real(url, init);
    };
    return null;
  })()`;
};

const textOf = async (browser: HubBrowser, expression: string): Promise<string> =>
  String(await browser.evaluate(expression));

const press = async (browser: HubBrowser, id: Screen['id']): Promise<void> => {
  const { css, nth } = PRESSES[id] ?? { css: '', nth: [] };
  for (const n of nth) {
    const click = `(() => { const e = document.querySelectorAll(${JSON.stringify(css)})[${String(n)}]; e?.click(); return e !== undefined; })()`;
    await seenIn(browser, { expression: click, timeout: PAINT_MS }, (pressed) => {
      expect(pressed).toBe(true);
    });
  }
};

const expectText = async (browser: HubBrowser, marker: string): Promise<void> => {
  await seenIn(browser, { expression: TEXT, timeout: PAINT_MS }, (text) => {
    expect(String(text)).toContain(marker);
  });
};

const expectEconomyPaths = async (browser: HubBrowser, game: Game): Promise<void> => {
  const paths = await browser.evaluate(ECONOMY_PATHS);
  const sent = Array.isArray(paths) ? paths.map(String) : [];
  expect(sent.length).toBeGreaterThan(0);
  expect(sent.filter((path) => path.includes('game=') !== (game === 'poe1'))).toEqual([]);
};

const renderScreen = async (
  browser: HubBrowser,
  screen: Screen,
  o: { readonly game: Game; readonly state: State; readonly at: string },
): Promise<void> => {
  const { game, state, at } = o;
  const route = `#/${screen.section}/${screen.id}?game=${game}`;
  await browser.evaluate(
    `performance.clearResourceTimings(); location.hash = ${JSON.stringify(route)}; null`,
  );
  if (state === 'filled' && markerOf(screen, game, state) !== 'serves PoE1 only') {
    await press(browser, screen.id);
  }
  await expectText(browser, markerOf(screen, game, state));
  const name = `${screen.id}-${game}-${state}-${at}`;
  const other = game === 'poe1' ? 'poe2' : 'poe1';
  expect(await textOf(browser, HEADER), name).toContain(LEAGUES[game]);
  const text = await textOf(browser, TEXT);
  expect(text, name).not.toContain(LEAGUES[other]);
  expect(
    SEEDED[other].filter((row) => text.includes(row)),
    name,
  ).toEqual([]);
  expect(await browser.evaluate(OVERFLOW), name).toEqual([]);
  expect(await browser.evaluate(LIGHT_SCHEMES), name).toEqual([]);
  // A list grows to the window's foot before it scrolls, so a tall window shows the seed whole.
  const low = at === '1280x800';
  if (
    low &&
    state === 'filled' &&
    LISTS.includes(screen.id) &&
    !text.includes('serves PoE1 only')
  ) {
    expect(await browser.evaluate(SCROLLING), name).toBeGreaterThan(0);
  }
  expect(await browser.evaluate(MISALIGNED), name).toEqual([]);
  await browser.screenshot(join(SHOTS, `${name}.png`));
  if (screen.id === 'economy' && state !== 'error') {
    await expectEconomyPaths(browser, game);
  }
};

const VIEWS = (['empty', 'filled', 'error'] as const).flatMap((state) =>
  SIZES.map((size) => ({ state, size, at: `${String(size.width)}x${String(size.height)}` })),
);

// The concurrent tests take their own expect: vitest counts the assertions of the shared one for the test that started last.
// Kept at this level for the layout of each screen at each size over a real answer.
describe.concurrent('hub PoE1 render, every window hidden', () => {
  slotPerTest();
  const folders = localDaemons();
  const daemons: Daemon[] = [];
  const urls = { empty: '', filled: '' };
  beforeAll(async () => {
    [urls.empty, urls.filled] = await Promise.all([start('empty'), start('filled')]);
  }, TEST_TIMEOUT_MS);
  afterAll(async () => {
    for (const daemon of daemons.splice(0)) {
      daemon.child.kill();
      await daemon.exited;
    }
    await folders.clean();
  });

  // Nothing leaves the machine: no contact builds no trade transport, and both poe.ninja jobs are off.
  const folderOf = async (state: Exclude<State, 'error'>): Promise<string> => {
    const dataDir = await folders.folder({
      trade: { poe1League: POE1_LEAGUE, poe2League: POE2_LEAGUE, ownAccounts: [OWN_ACCOUNT] },
      ninja: { enabled: false },
      'ninja-poe1': { enabled: false },
    });
    if (state === 'filled') {
      await seedHub(dataDir);
    }
    return dataDir;
  };

  const start = async (state: Exclude<State, 'error'>): Promise<string> => {
    const daemon = spawnBundleDaemon(await folderOf(state));
    daemons.push(daemon);
    return `http://127.0.0.1:${String(await ready(daemon))}/hub/`;
  };

  it.for(VIEWS)(
    "$state at $at: each of My market, Sales, Stash, Snapshots, Economy and Budget renders under PoE1 with no console error and no horizontal overflow, the header reads the PoE1 league, and under PoE2 each renders as the S14 render case, Economy's recorded paths holding no game key",
    { timeout: TEST_TIMEOUT_MS },
    async ({ state, size, at }, { expect: own, skip }) => {
      const url = urls[state === 'empty' ? 'empty' : 'filled'];
      const browser = await openHubBrowser({ url, ...size });
      if (browser.kind === 'no-browser') {
        // No browser on the machine is 'did not run', a skip naming the paths searched, never a pass.
        skip(`did not run: no Chromium-family browser at ${browser.searched.join(', ')}`);
        return;
      }
      try {
        await browser.evaluate(answersOf(state));
        for (const game of GAMES[state]) {
          for (const screen of SCREENS) {
            await renderScreen(browser, screen, { game, state, at });
          }
        }
        own(browser.consoleErrors(), `${state} ${at}`).toEqual([]);
      } finally {
        await browser.close();
      }
    },
  );
});
