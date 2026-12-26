// @layer e2e. S21 R30, S24 R6a: the quick widget of each game's built overlay, every window hidden on the fake daemon, stays
// between its 22rem and 26rem with a crowded answer: the chips take further rows, a long warning wraps, nothing is cut.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, it, vi } from 'vitest';
import { z } from 'zod';
import { copyItemEvent, deliver } from './cdp-client.ts';
import { e2ePaths, START_MS } from './overlay-app.ts';
import { expectDrawn, expectNothingShown, okResponse, overlayPerTest } from './scenario-support.ts';

const TEST_MS = loadScaledMs(240_000);
const ITEMS = join(e2ePaths().repo, 'packages', 'game-data', 'test', 'fixtures');
const GAMES = [
  { game: 'poe1', item: join(ITEMS, 'poe1', 'items', '11-rare.txt'), name: 'Dread Stride' },
  { game: 'poe2', item: join(ITEMS, 'poe2', 'tfx', 'ring-rare.txt'), name: 'Rune Loop' },
] as const;
/** The gray-900 of both hosts' widget surface (`widget-default-style`). */
const SURFACE = 'rgb(26, 32, 44)';

const WARNING =
  "Old prices: poe.ninja's prices for this league are 24 hours old and may have moved since, so check the newest listings yourself before you list the item.";

/** A cached answer with a full status row and a warning longer than the widget. */
const crowded = (): string =>
  JSON.stringify({
    ...okResponse(),
    cached: true,
    ageMinutes: 47,
    cachedFrom: 'panel',
    spend: { searches: 0, fetches: 0 },
    warnings: [WARNING],
    trash: true,
    facts: {
      droppedMods: ['+# to maximum Life', '#% increased Rarity of Items found'],
      loweredMins: true,
      soften: null,
      relaxedIdentity: [],
      medianAgeDays: 3,
      freshCount: 4,
      stale: true,
      priceFixing: false,
      populationSwap: null,
    },
  });

const Layout = z
  .object({
    rem: z.number().positive(),
    /** The widget's left edge, and the stash panel's right one: 986 px of a 1600 px high game (APT's and EE2's ratio). */
    left: z.number(),
    panel: z.number(),
    surface: z.string(),
    title: z.string(),
    width: z.number(),
    chipRows: z.number(),
    chipLines: z.array(z.number()),
    warningLines: z.number(),
    /** The elements whose box ends past the widget's, or whose content is wider than their box. */
    cut: z.array(z.string()),
  })
  .nullable();

const LAYOUT = `(() => {
  const q = document.querySelector('.ew-quick');
  if (q === null || !q.checkVisibility() || q.querySelector('.ew-cached') === null) return null;
  const box = q.getBoundingClientRect();
  const lines = (e) => { const r = document.createRange(); r.selectNodeContents(e); return new Set([...r.getClientRects()].map((c) => Math.round(c.top))).size; };
  const chips = [...q.querySelectorAll('.ew-status > span, .ew-facts > span')];
  return {
    rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
    left: box.left,
    panel: (innerHeight * 986) / 1600,
    surface: getComputedStyle(q).backgroundColor,
    title: q.querySelector('.ew-quick-name')?.textContent ?? '',
    width: box.width,
    chipRows: new Set(chips.map((c) => Math.round(c.getBoundingClientRect().top))).size,
    chipLines: chips.map(lines),
    warningLines: lines(q.querySelector('.ew-warnings li')),
    cut: [...q.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > box.right + 0.5 || (e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1)).map((e) => e.tagName.toLowerCase() + '.' + String(e.className)),
  };
})()`;

// Kept at this level for the laid out width and wrap.
describe.concurrent('quick widget width, every window hidden', () => {
  const start = overlayPerTest();

  it.for(GAMES)(
    'the $game widget stands at the edge of the stash panel on the widget surface of its host with the item name, within 22rem and 26rem with a crowded answer, its chips on further rows, each on one line, a long warning wrapped and nothing cut',
    { timeout: TEST_MS },
    async ({ game, item, name }, test) => {
      const { expect } = test;
      const run = await start({ test, game }, crowded());
      const { cdp } = run;
      const x = z.number().parse(await cdp.evaluate('window.screenX')) + 10;
      const text = readFileSync(item, 'utf8');
      await cdp.evaluate(
        deliver(copyItemEvent(text, { target: 'price-suggest-quick', x, y: 300 })),
      );
      const layout = await vi.waitFor(
        async () => {
          const read = Layout.parse(await cdp.evaluate(LAYOUT));
          if (read === null) {
            throw new Error('the quick widget draws no cached answer yet');
          }
          return read;
        },
        { timeout: START_MS, interval: 25 },
      );
      expectDrawn(await run.capture(`quick-width-${game}`));
      process.stderr.write(`e2e evidence quick-width ${game}: ${JSON.stringify(layout)}\n`);

      expect(layout.left).toBeCloseTo(layout.panel, 0);
      expect(layout.surface).toBe(SURFACE);
      expect(layout.title).toBe(name);
      expect(layout.width).toBeLessThanOrEqual(26 * layout.rem);
      expect(layout.width).toBeGreaterThanOrEqual(22 * layout.rem);
      expect(layout.chipRows).toBeGreaterThan(1);
      expect(layout.chipLines).toEqual(layout.chipLines.map(() => 1));
      expect(layout.warningLines).toBeGreaterThan(1);
      expect(layout.cut).toEqual([]);
      await expectNothingShown(run);
    },
  );
});
