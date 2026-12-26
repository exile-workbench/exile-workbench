// @layer e2e. S6 R34, R36, AC35, AC37, AC39 and S48 R14, AC42, the built overlay hidden on a fake daemon: the pinned card
// is as high as what it holds, so Search stays in view while there is room for it; in a window 480 px
// high with the fullest price card each filter, Trade and the first listings can be scrolled into view; APT's bulk search
// with no offer keeps its market ratio row; a plugin panel whose file failed once opens on the next item.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, it, vi } from 'vitest';
import { z } from 'zod';
import { copyItemEvent, deliver, type Cdp } from './cdp-client.ts';
import { e2ePaths, START_MS } from './overlay-app.ts';
import {
  expectDrawn,
  expectNothingShown,
  okResponse,
  overlayPerTest,
  waitOk,
  SCALES,
  toScale,
} from './scenario-support.ts';
import { json, tradeListings, ROWS, SEARCH_CLICK } from './trade-listings.ts';

const TEST_MS = loadScaledMs(120_000);
const ITEMS = join(e2ePaths().repo, 'packages', 'game-data', 'test', 'fixtures');
const POE2 = join(ITEMS, 'poe2', 'tfx');
const POE1 = join(ITEMS, 'poe1', 'items');
const WAIT = { timeout: START_MS, interval: 25 } as const;

const step = (index: number) => ({
  index,
  kind: index === 1 ? 'anchor' : 'drop',
  mods: 4,
  total: index,
  dropped: null,
  softened: null,
  factor: null,
  verdict: 'too few',
});

/** The card at its fullest: facts, two long warnings and three steps. */
const fullest = (): string =>
  JSON.stringify({
    ...okResponse(),
    facts: {
      droppedMods: ['a'],
      loweredMins: true,
      soften: { path: 'all', factor: 0.85 },
      relaxedIdentity: ['base'],
      medianAgeDays: 5.4,
      freshCount: 0,
      stale: true,
      priceFixing: true,
      populationSwap: null,
    },
    warnings: ['a long warning of the daemon '.repeat(5), 'another long warning '.repeat(6)],
    steps: [1, 2, 3].map(step),
    shown: {
      unit: 'exalted',
      price: 40,
      band: { low: 38, high: 44 },
      info: null,
      market: { asks: 47, comparables: 20, outliers: 2, own: 1 },
    },
  });

const press = async (cdp: Cdp, file: string): Promise<void> => {
  await cdp.evaluate(deliver(copyItemEvent(readFileSync(file, 'utf8'))));
};

// What a player can bring under the pointer by scrolling the item from its start to its end: a target counts once its
// middle is the topmost thing there. The filters are the fields and buttons before the card.
const Reach = z.object({
  scrolls: z.boolean(),
  headlineAtStart: z.boolean(),
  filters: z.number(),
  filtersMissed: z.number(),
  trade: z.boolean(),
  rows: z.number(),
});
const REACH = `(() => {
  const card = document.querySelector('#price-window .ew-price-panel');
  const root = card.closest('.p-4.layout-column');
  const dock = [...root.children].find((c) => c.contains(card));
  const before = [...root.children].slice(0, [...root.children].indexOf(dock));
  const shown = (e) => e.checkVisibility();
  const filters = before.flatMap((c) => [...c.querySelectorAll('input, button')]).filter(shown);
  const trade = [...root.querySelectorAll('button')].filter((b) => b.textContent.trim().startsWith('Trade'));
  const rows = ${ROWS};
  const onTop = (e) => {
    const r = e.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit !== null && (e.contains(hit) || (hit.contains(e) && !hit.contains(card)));
  };
  root.scrollTop = 0;
  const headlineAtStart = onTop(card.querySelector('.ew-headline'));
  const seen = new Set();
  const max = root.scrollHeight - root.clientHeight;
  for (let at = 0; at < max + 24; at += 24) {
    root.scrollTop = at;
    for (const e of [...filters, ...trade, ...rows]) if (onTop(e)) seen.add(e);
  }
  const reached = (all) => all.filter((e) => seen.has(e)).length;
  return { scrolls: max > 0, headlineAtStart, filters: filters.length, filtersMissed: filters.length - reached(filters), trade: reached(trade) > 0, rows: reached(rows) };
})()`;

const OPEN_STEPS = `(() => {
  const toggle = document.querySelector('#price-window .ew-steps-toggle');
  if (toggle.getAttribute('aria-expanded') !== 'true') toggle.click();
})()`;

// The pinned card at the top of the scroll: the empty ground under what it holds, the height everything would need, and
// whether Search can be pressed there.
const Fit = z.object({ blank: z.number(), fits: z.boolean(), searchInView: z.boolean() });
const FIT = `(() => {
  const card = document.querySelector('#price-window .ew-price-panel');
  const root = card.closest('.p-4.layout-column');
  root.scrollTop = 0;
  const dock = [...root.children].find((c) => c.contains(card));
  const search = [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Search');
  const box = dock.getBoundingClientRect();
  const drawn = card.getBoundingClientRect();
  const row = search.getBoundingClientRect();
  const needed = box.top - root.getBoundingClientRect().top + drawn.height + 28 + row.height + 32;
  const hit = document.elementFromPoint(row.left + row.width / 2, row.top + row.height / 2);
  return {
    blank: Math.max(0, box.bottom - drawn.bottom),
    fits: needed <= root.clientHeight,
    searchInView: row.bottom <= innerHeight && hit !== null && search.contains(hit),
  };
})()`;

const textOf = (selector: string): string =>
  `[...document.querySelectorAll(${JSON.stringify(selector)})].map((e) => e.textContent.trim()).join('|')`;

// Kept at this level for the layout: what stays in view, what scrolls, and a plugin file Chromium failed to load once.
describe.concurrent('the price window in use, every window hidden', () => {
  const start = overlayPerTest();

  it.for([
    { game: 'poe2', card: 'small', file: join(POE2, 'ring-rare.txt') },
    { game: 'poe2', card: 'full', file: join(POE2, 'ring-rare.txt') },
    { game: 'poe1', card: 'small', file: join(POE1, '11-rare.txt') },
    { game: 'poe1', card: 'full', file: join(POE1, '11-rare.txt') },
  ] as const)(
    '$game, a $card card at 1080p at 100, 150 and 225 %: no empty ground under the card, Search in view while there is room, the five cheapest reachable',
    { timeout: TEST_MS },
    async ({ game, card, file }, test) => {
      const { expect } = test;
      const body = card === 'full' ? fullest() : JSON.stringify(okResponse());
      const run = await start({ test, game }, body, tradeListings());
      const { cdp } = run;
      const seen: unknown[] = [];
      for (const at of SCALES) {
        const { scale } = at;
        await toScale(cdp, at);
        await press(cdp, file);
        await vi.waitFor(async () => {
          expect(await cdp.evaluate(`${ROWS}.length`)).toBe(0);
        }, WAIT);
        await waitOk(cdp);
        if (card === 'full') {
          await cdp.evaluate(OPEN_STEPS);
        }
        const fit = Fit.parse(await cdp.evaluate(FIT));
        expectDrawn(await run.capture(`card-${game}-${card}-${String(scale)}-before`));
        await vi.waitFor(async () => {
          expect(await cdp.evaluate(SEARCH_CLICK)).toBe(true);
        }, WAIT);
        await vi.waitFor(async () => {
          expect(await cdp.evaluate(`${ROWS}.length`)).toBeGreaterThan(4);
        }, WAIT);
        expectDrawn(await run.capture(`card-${game}-${card}-${String(scale)}-after`));
        const reach = Reach.parse(await cdp.evaluate(REACH));
        expectDrawn(await run.capture(`card-${game}-${card}-${String(scale)}-results`));
        seen.push({ scale, ...fit, ...reach });
      }
      process.stderr.write(`e2e evidence card ${game} ${card}: ${JSON.stringify(seen)}\n`);
      const bad = z
        .array(Fit.extend(Reach.shape))
        .parse(seen)
        .filter(
          (at) =>
            at.blank > 20 || (at.fits && !at.searchInView) || at.filtersMissed > 0 || at.rows < 5,
        );
      expect(bad).toEqual([]);
      // The small card has room for Search on the whole screen, else the check above proves nothing.
      expect(seen[0]).toMatchObject(card === 'small' ? { fits: true, searchInView: true } : {});
      // The window 480 px high: the price is in view at the start, the rest scrolls into it.
      const low = Reach.parse(seen.at(-1));
      expect(low).toMatchObject({ scrolls: true, headlineAtStart: true, trade: true });
      expect(low.filters).toBeGreaterThan(0);
      await expectNothingShown(run);
    },
  );

  it.for([
    {
      known: 'a poe.ninja price',
      lines: [{ name: 'Exalted Orb', chaos: 12, graph: [] }],
      drawn: { rows: 1, said: '' },
    },
    {
      known: 'none',
      lines: [],
      drawn: {
        rows: 0,
        said: 'Nobody offers this for the chosen currency right now: search again later.',
      },
    },
  ])(
    "APT's bulk search with no offer and $known: the market ratio row stays, and the sentence stands only where no row does",
    { timeout: TEST_MS },
    async ({ lines, drawn }, test) => {
      const { expect } = test;
      const orb = readFileSync(join(POE1, '01-chaos-orb-stack.txt'), 'utf8');
      const dense = [
        { type: 'Currency', lines: [{ name: 'Divine Orb', chaos: 150, graph: [] }, ...lines] },
        { type: 'DivinationCard', lines },
      ];
      const { cdp } = await start({ test, game: 'poe1' }, JSON.stringify(okResponse()), {
        'POST /trade/exchange/*': json({ id: 'q2', result: {}, total: 0 }),
        'GET /ninja/poe1/dense': json({ lines: dense }),
      });
      // The ratio is read once, when a search starts, so the rates are in first: the head shows chaos per divine.
      await press(cdp, join(POE1, '11-rare.txt'));
      await vi.waitFor(async () => {
        expect(await cdp.evaluate("document.querySelector('#price-window').innerText")).toContain(
          '150',
        );
      }, WAIT);
      await cdp.evaluate(deliver(copyItemEvent(orb.replaceAll('Chaos Orb', 'Exalted Orb'))));
      await waitOk(cdp);

      await vi.waitFor(async () => {
        const rows = await cdp.evaluate(`${ROWS}.length`);
        const said = await cdp.evaluate(textOf('#price-window .ew-nothing-listed'));
        expect({ rows, said }).toEqual(drawn);
      }, WAIT);
    },
  );

  it(
    'a plugin panel whose file main could not serve once opens on the next item, in the real browser engine',
    async (test) => {
      const { expect } = test;
      const file = 'export default (element) => { element.append("acme drawn"); };';
      const hash = createHash('sha256').update(file).digest('hex').slice(0, 12);
      const asked: string[] = [];
      const panelFile = 'GET /v1/plugins/*';
      const { cdp } = await start({ test, game: 'poe2' }, JSON.stringify(okResponse()), {
        'GET /v1/plugin-panels': json({
          ok: true,
          panels: [{ name: 'acme', title: 'Acme', panel: { file: 'panel.js', hash }, assets: [] }],
        }),
        [panelFile]: ({ path }) => {
          asked.push(path);
          return asked.length === 1
            ? { status: 503, body: '{"ok":false}' }
            : { status: 200, body: file, headers: { 'content-type': 'text/javascript' } };
        },
      });
      await press(cdp, join(POE2, 'ring-rare.txt'));
      await vi.waitFor(async () => {
        expect(await cdp.evaluate(textOf('.ew-plugin-panel-error p'))).toContain(
          'This panel could not be opened',
        );
      }, WAIT);

      await press(cdp, join(POE2, 'amulet-rare.txt'));
      await vi.waitFor(async () => {
        expect(await cdp.evaluate(textOf('.ew-plugin-panel-body'))).toBe('acme drawn');
        expect(await cdp.evaluate(textOf('.ew-plugin-panel-error'))).toBe('');
      }, WAIT);
      expect(asked).toHaveLength(2);
    },
    TEST_MS,
  );
});
