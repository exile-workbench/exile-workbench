// @layer e2e. S20 R19, AC11, AC12: the built overlay, every window hidden on the fake daemon, draws the redesigned
// price panel for each view and the quick widget, measures the rendered look, and proves the panel sheet leaves EE2's
// own page as it was. Each test ends by proving the host stayed untouched.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  startFakeDaemon,
  type FakeDaemon,
  type FakeHandler,
  type FakeReply,
  type FakeRequest,
} from '../fake-daemon.ts';
import { copyItemEvent, deliver, Panel, PANEL_VIEW } from './cdp-client.ts';
import { e2ePaths, START_MS } from './overlay-app.ts';
import {
  expectDrawn,
  expectNothingShown,
  okResponse,
  waitOk,
  overlayBuilt,
  overlayFor,
} from './scenario-support.ts';

const TEST_MS = loadScaledMs(240_000);
const PATHS = e2ePaths();
const RING = readFileSync(
  join(PATHS.repo, 'packages', 'game-data', 'test', 'fixtures', 'poe2', 'tfx', 'ring-rare.txt'),
  'utf8',
);
const HEADLINE_MIN_PX = 30;
const HEADLINE_OVER_CHIP = 2.5;
const REFRESH_MIN_PX = 24;
const WIDTH_SLACK_PX = 1;
const EE2_MIN_ELEMENTS = 50;
const TRANSPARENT = 'rgba(0, 0, 0, 0)';

// scenario-support.ts's fixed routes, here because its priceDaemon answers /price with one body and status 200 only:
// this file switches the answer (and its status) between presses on one running overlay.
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

const ok = (body: Readonly<Record<string, unknown>> = {}): FakeReply => ({
  status: 200,
  body: JSON.stringify({ ...okResponse(), ...body }),
});

/** A fake daemon whose /price answer the test sets before each press. */
const switchDaemon = async (): Promise<{
  readonly daemon: FakeDaemon;
  readonly prices: FakeRequest[];
  readonly answer: (reply: FakeReply) => void;
}> => {
  const prices: FakeRequest[] = [];
  let next = ok();
  const handlers: Record<string, FakeHandler> = Object.fromEntries(
    FIXED_ROUTES.map(([route, body]) => [route, () => ({ status: 200, body })]),
  );
  handlers['POST /price'] = (request) => {
    prices.push(request);
    return next;
  };
  const daemon = await startFakeDaemon(handlers);
  return {
    daemon,
    prices,
    answer: (reply) => {
      next = reply;
    },
  };
};

// The answers of panel-layout.test.ts's written-out cases, over the S4 fixture's ok answer.
const NO_PRICE = { price: null, divine: null, basis: null, band: null } as const;
const INSUFFICIENT = {
  ...NO_PRICE,
  status: 'insufficient_data',
  warnings: ['no fresh asks: none listed or repriced in the last 2 days', 'the base is rare'],
  shown: {
    unit: 'exalted',
    price: null,
    band: null,
    info: {
      low: 40,
      high: 40,
      reason: 'no fresh asks: none listed or repriced in the last 2 days',
    },
  },
} as const;
const CANDIDATES = {
  ...NO_PRICE,
  status: 'no-market',
  comparables: 0,
  queryId: null,
  rung: null,
  spend: { searches: 5, fetches: 0 },
  warnings: ['No market: nothing comparable is listed right now.'],
  shown: { unit: 'exalted', price: null, band: null, info: null },
  uniqueCandidates: ['Ventor', 'Andvarius'],
} as const;
const LIMITED = {
  ok: false,
  error: 'rate limited',
  reason: 'rate-limited',
  retryAfterSec: 7,
} as const;
const SITE_DOWN = {
  ok: false,
  error: 'the call failed (http): HTTP 502',
  reason: 'upstream',
} as const;
const SESSION_REFUSED = {
  ok: false,
  error: 'trade2 answered 403: Forbidden',
  reason: 'session-refused',
} as const;

type Case = {
  readonly name: string;
  readonly reply: FakeReply;
  readonly view: string;
  /** A selector only this case's answer draws, so the wait never reads the previous case's frame. */
  readonly marker: string;
  readonly headline: boolean;
};

const CASES = [
  { name: 'ok', reply: ok(), view: 'ok', marker: '.ew-headline', headline: true },
  {
    name: 'cached',
    // A cached answer spent nothing (contracts checkCachedAnswer).
    reply: ok({ cached: true, ageMinutes: 30, spend: { searches: 0, fetches: 0 } }),
    view: 'ok',
    marker: '.ew-cached',
    headline: true,
  },
  {
    name: 'insufficient',
    reply: ok(INSUFFICIENT),
    view: 'insufficient',
    marker: '.ew-info',
    headline: false,
  },
  {
    name: 'refused-429',
    reply: { status: 429, body: JSON.stringify(LIMITED) },
    view: 'refused',
    marker: '.ew-wait',
    headline: false,
  },
  {
    // PROPOSED 11.12.2026: the site down (S1's upstream), its sentence with the daemon's text under it.
    name: 'refused-502',
    reply: { status: 502, body: JSON.stringify(SITE_DOWN) },
    view: 'refused',
    marker: '.ew-refused-detail',
    headline: false,
  },
  {
    name: 'candidates',
    reply: ok(CANDIDATES),
    view: 'candidates',
    marker: '.ew-candidates',
    headline: false,
  },
  {
    // After candidates, so its detail line is never the 502's frame.
    name: 'refused-403',
    reply: { status: 503, body: JSON.stringify(SESSION_REFUSED) },
    view: 'refused',
    marker: '.ew-refused-detail',
    headline: false,
  },
] as const satisfies readonly Case[];

const Look = z.object({
  cardWidth: z.number(),
  contentWidth: z.number(),
  chip: z.object({ background: z.string(), border: z.string(), borderWidth: z.number() }),
  headlinePx: z.number().nullable(),
  chipPx: z.number().nullable(),
  refresh: z.object({ height: z.number(), border: z.number() }).nullable(),
  dpr: z.number().positive(),
  sheets: z.number(),
});
type Look = z.infer<typeof Look>;

/** The panel's rendered look inside `root` (the price window or the quick widget), from computed styles. */
const lookOf = (root: string): string => {
  const panel = JSON.stringify(root + ' .ew-price-panel');
  return `(() => { const p = document.querySelector(${panel}); const parent = p.parentElement; const ps = getComputedStyle(parent); const chip = getComputedStyle(p.querySelector('.ew-status .ew-view')); const px = (sel) => { const e = p.querySelector(sel); return e === null ? null : parseFloat(getComputedStyle(e).fontSize); }; const rf = p.querySelector('.ew-refresh'); return { cardWidth: p.getBoundingClientRect().width, contentWidth: parent.getBoundingClientRect().width - parseFloat(ps.borderLeftWidth) - parseFloat(ps.borderRightWidth) - parseFloat(ps.paddingLeft) - parseFloat(ps.paddingRight), chip: { background: chip.backgroundColor, border: chip.borderTopColor, borderWidth: parseFloat(chip.borderTopWidth) }, headlinePx: px('.ew-headline'), chipPx: px('.ew-status .ew-view'), refresh: rf === null ? null : { height: rf.getBoundingClientRect().height, border: parseFloat(getComputedStyle(rf).borderTopWidth) }, dpr: devicePixelRatio, sheets: document.querySelectorAll('style[data-ew-panel]').length }; })()`;
};

/** AC11's bounds on one drawn view. */
const expectLook = (look: Look, opts: { readonly headline: boolean }): void => {
  expect(Math.abs(look.cardWidth - look.contentWidth)).toBeLessThanOrEqual(WIDTH_SLACK_PX);
  const chipColoured =
    look.chip.background !== TRANSPARENT ||
    (look.chip.border !== TRANSPARENT && look.chip.borderWidth > 0);
  expect(chipColoured).toBe(true);
  if (look.refresh !== null) {
    expect(look.refresh.height).toBeGreaterThanOrEqual(REFRESH_MIN_PX);
    // A 1 px border is drawn as whole device pixels: floor(dpr) of them, so 2 / 2.25 at a 225 % display scale.
    const onePx = Math.max(1, Math.floor(look.dpr)) / look.dpr;
    expect(look.refresh.border).toBeGreaterThan(onePx - 0.01);
  }
  expect(look.headlinePx !== null).toBe(opts.headline);
  if (look.headlinePx !== null) {
    expect(look.headlinePx).toBeGreaterThanOrEqual(HEADLINE_MIN_PX);
    expect(look.chipPx).not.toBeNull();
    expect(look.headlinePx).toBeGreaterThanOrEqual(HEADLINE_OVER_CHIP * (look.chipPx ?? 0));
  }
};

const presentIn = (root: string, selector: string): string =>
  `document.querySelector(${JSON.stringify([root, '.ew-price-panel', selector].join(' '))}) !== null`;

const SIDES = ['top', 'right', 'bottom', 'left'] as const;
// AC12's values as longhands (a shorthand's computed serialisation can be empty), and the values EE2's Tailwind 3
// composes from --tw-* variables, which the panel sheet's global @property rules could re-type. Compared always, beside
// every property the computed style enumerates.
const ac12Props = (): readonly string[] => [
  'color',
  'background-color',
  'font-size',
  'font-weight',
  ...SIDES.flatMap((s) => [
    `padding-${s}`,
    `margin-${s}`,
    `border-${s}-width`,
    `border-${s}-color`,
  ]),
  ...['top-left', 'top-right', 'bottom-right', 'bottom-left'].map((c) => `border-${c}-radius`),
  'box-shadow',
];
const TW_DRIVEN = ['transform', 'filter', 'backdrop-filter', 'background-image'] as const;

const Isolation = z.object({
  elements: z.number(),
  values: z.number(),
  twVars: z.number(),
  diffs: z.array(
    z.object({ element: z.string(), prop: z.string(), on: z.string(), off: z.string() }),
  ),
  /** Per name, the elements on which only the panel sheet's @property initial value sets a --tw-* variable. */
  added: z.record(z.string(), z.number()),
  headlineOn: z.string(),
  headlineOff: z.string(),
  sheets: z.number(),
  sheetOn: z.boolean(),
});

/**
 * Every element of the price window outside `.ew-ui`, its computed values with the panel sheet on and with
 * `style[data-ew-panel]` disabled, in one synchronous script so the DOM cannot change between the reads. Besides
 * AC12's values, every property either state enumerates is compared, custom ones included: a `--tw-*` variable EE2's
 * own sheet sets (a value with the panel sheet off) must keep it, a variable only the panel's @property gives a value is
 * counted in `added` (no EE2 rule reads it, so it changes nothing drawn).
 */
const ISOLATION = `(() => {
  const PROPS = ${JSON.stringify([...ac12Props(), ...TW_DRIVEN])};
  const style = document.querySelector('style[data-ew-panel]');
  const headline = document.querySelector('#price-window .ew-headline');
  const win = document.querySelector('#price-window');
  // Our own wraps around the card (ee2/0014) take the card's height: they are no EE2 elements.
  const dock = document.querySelector('#price-window .ew-price-panel').closest('.sticky');
  const outside = [win, ...win.querySelectorAll('*')].filter((e) => e.closest('.ew-ui') === null && !dock.contains(e));
  const styles = outside.map((e) => getComputedStyle(e));
  const all = new Set(PROPS);
  const collect = () => { for (const s of styles) { for (let i = 0; i < s.length; i += 1) { all.add(s[i]); } } };
  collect();
  style.disabled = true;
  collect();
  style.disabled = false;
  const names = [...all];
  const snap = () => styles.map((s) => names.map((p) => s.getPropertyValue(p).trim()));
  const keywords = () => outside.map((e) => names.map((p) => (p.startsWith('margin') ? String(e.computedStyleMap().get(p)) : '')));
  const on = snap();
  const kwOn = keywords();
  const headlineOn = getComputedStyle(headline).fontSize;
  style.disabled = true;
  const off = snap();
  const kwOff = keywords();
  const headlineOff = getComputedStyle(headline).fontSize;
  style.disabled = false;
  const diffs = [];
  const added = {};
  // A margin that is the keyword auto with the sheet on and off is the free space of its column (EE2's mt-auto spacer under
  // the filters): the panel's own height moves it, no rule of the panel sheet sets it, so its used px value is no leak.
  // A margin the sheet turns from auto into a length (or back) still counts as a diff.
  const freeSpace = (i, j) => kwOn[i][j] === 'auto' && kwOff[i][j] === 'auto';
  outside.forEach((e, i) => names.forEach((p, j) => {
    if (on[i][j] === off[i][j]) return;
    if (freeSpace(i, j)) return;
    if (p.startsWith('--tw-') && off[i][j] === '') {
      added[p] = (added[p] ?? 0) + 1;
      return;
    }
    diffs.push({ element: e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + ' ' + String(e.className), prop: p, on: on[i][j], off: off[i][j] });
  }));
  return { elements: outside.length, values: names.length, twVars: names.filter((n) => n.startsWith('--tw-')).length, diffs: diffs.slice(0, 40), added, headlineOn, headlineOff, sheets: document.querySelectorAll('style[data-ew-panel]').length, sheetOn: !style.disabled };
})()`;

// Kept at this level for the computed style of the built sheet, and EE2's own page left as it was.
describe.concurrent('panel render, every window hidden', () => {
  overlayBuilt();

  it(
    "ok, cached, insufficient, refused 429, refused 502, candidates, refused 403 and the quick widget are drawn to panel-<case>.png with the headline at least 30 px and 2.5 times the chips' text, the card at its container's width, a coloured view chip, a 24 px bordered refresh button and one panel sheet after three presses",
    async (test) => {
      const { expect } = test;
      const fake = await switchDaemon();
      const run = await overlayFor(test, fake.daemon);
      const cdp = run.cdp;
      const looks: Record<string, Look> = {};
      const shots: string[] = [];
      const draw = async (
        name: string,
        root: string,
        opts: { readonly headline: boolean },
      ): Promise<void> => {
        expectDrawn(await run.capture(`panel-${name}`));
        shots.push(join(PATHS.out, `panel-${name}.png`));
        const look = Look.parse(await cdp.evaluate(lookOf(root)));
        looks[name] = look;
        expectLook(look, opts);
      };
      for (const c of CASES) {
        const asked = fake.prices.length;
        fake.answer(c.reply);
        await cdp.evaluate(deliver(copyItemEvent(RING)));
        await vi.waitFor(
          async () => {
            expect(fake.prices).toHaveLength(asked + 1);
            const view = Panel.parse(await cdp.evaluate(PANEL_VIEW));
            expect(view?.classes, `${c.name}: ${view?.text ?? 'no panel'}`).toContain(
              `ew-view-${c.view}`,
            );
            expect(view?.drawn).toBe(true);
            expect(await cdp.evaluate(presentIn('#price-window', c.marker))).toBe(true);
          },
          { timeout: START_MS, interval: 25 },
        );
        await draw(c.name, '#price-window', { headline: c.headline });
      }
      // The refresh control shows only on a cached answer (panel-state canRefresh, S6 R29).
      expect(looks['cached']?.refresh).not.toBeNull();

      // The quick widget beside the stash panel, on the ok answer.
      const screenX = z.number().parse(await cdp.evaluate('window.screenX'));
      const asked = fake.prices.length;
      fake.answer(ok());
      await cdp.evaluate(
        deliver(copyItemEvent(RING, { target: 'price-suggest-quick', x: screenX + 10, y: 300 })),
      );
      await vi.waitFor(
        async () => {
          expect(fake.prices).toHaveLength(asked + 1);
          expect(
            await cdp.evaluate(
              "(() => { const q = document.querySelector('.ew-quick'); return q !== null && q.checkVisibility() && q.querySelector('.ew-headline') !== null; })()",
            ),
          ).toBe(true);
        },
        { timeout: START_MS, interval: 25 },
      );
      await draw('quick', '.ew-quick', { headline: true });

      // Six presses and two mounted panels, one sheet.
      expect(fake.prices.length).toBeGreaterThanOrEqual(3);
      expect(looks['quick']?.sheets).toBe(1);
      process.stderr.write(
        `e2e evidence panel-render: ${shots.join(' ')} looks ${JSON.stringify(looks)}\n`,
      );
      await expectNothingShown(run);
    },
    TEST_MS,
  );

  it(
    "at least 50 EE2 elements keep their computed style with the panel sheet disabled, and the headline's size changes (the control)",
    async (test) => {
      const { expect } = test;
      const fake = await switchDaemon();
      const run = await overlayFor(test, fake.daemon);
      const cdp = run.cdp;
      await cdp.evaluate(deliver(copyItemEvent(RING)));
      await waitOk(cdp);
      const isolation = Isolation.parse(await cdp.evaluate(ISOLATION));
      process.stderr.write(
        `e2e evidence panel-isolation: ${String(isolation.elements)} EE2 elements, ${String(isolation.values)} computed values each (${String(isolation.twVars)} of them --tw-* variables), diffs ${JSON.stringify(isolation.diffs)}, set only by the panel's @property ${JSON.stringify(isolation.added)}, headline ${isolation.headlineOn} on, ${isolation.headlineOff} off\n`,
      );
      expect(isolation.elements).toBeGreaterThanOrEqual(EE2_MIN_ELEMENTS);
      expect(isolation.diffs).toEqual([]);
      expect(isolation.headlineOn).not.toBe(isolation.headlineOff);
      expect(isolation.sheets).toBe(1);
      expect(isolation.sheetOn).toBe(true);
      await expectNothingShown(run);
    },
    TEST_MS,
  );
});
