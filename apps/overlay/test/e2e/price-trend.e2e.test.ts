// @layer e2e. S6 R54, AC64, the built PoE2 overlay hidden on a fake daemon: EE2's own poe.ninja row reads "about" before the
// price of a unique whose lines differ from copy to copy, the reason in its title, and any other unique's row has no mark.
import { loadScaledMs, readFixture } from '@exile-workbench/config/testing';
import { LINES_VARY_TIP } from '@exile-workbench/contracts/lines-vary';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { copyItemEvent, deliver } from './cdp-client.ts';
import { START_MS } from './overlay-app.ts';
import {
  expectDrawn,
  expectNothingShown,
  okResponse,
  overlayPerTest,
  SCALES,
  toScale,
  waitOk,
  waitShown,
} from './scenario-support.ts';
import { json } from './trade-listings.ts';

const PRISM = `Item Class: Jewels
Rarity: Unique
Prism of Belief
Diamond
--------
Limited to: 1
--------
Item Level: 82
--------
{ Unique Modifier }
+1(1-3) to Level of all Comet Skills
--------
Corrupted
`;

/** poe.ninja's line as EE2 cuts it out of the overview: its keys in this order, the graph last. */
const lineOf = (name: string, variant: string, primaryValue: number): object => ({
  ...{ name, variant, primaryValue, detailsId: name },
  sparkline: { totalChange: 3, data: [0, 1, 2, 1, 3, 2, 3] },
});

const overview = (): object => ({
  core: { rates: { exalted: 357, chaos: 40 }, primary: 'divine', secondary: 'chaos' },
  overviews: [
    { type: 'UniqueJewels', lines: [lineOf('Prism of Belief', 'Diamond', 0.003)] },
    { type: 'UniqueAccessories', lines: [lineOf('Headhunter', 'Heavy Belt', 21)] },
  ],
});

const namespaces = (): object => ({
  schemaVersion: 1,
  map: ['UniqueJewels', 'UniqueAccessories'].map((type) => ({
    ...{ ns: 'UNIQUE', cx: false, url: type, type },
  })),
});

const RowSchema = z.object({ text: z.string(), title: z.string().nullable() }).nullable();
/** The row's price: the element with the mark's title, else the innermost one a reader sees as `price` alone. */
const rowOf = (price: string): string => `(() => {
  const said = (e) => e.innerText?.replaceAll('\\u200A', '').replace(/\\s+/gu, ' ').trim();
  const all = [...document.querySelectorAll('#price-window *')];
  const row = all.find((e) => e.title === ${JSON.stringify(LINES_VARY_TIP)}) ?? all.findLast((e) => said(e) === ${JSON.stringify(price)});
  return row === undefined ? null : { text: said(row), title: row.getAttribute('title') };
})()`;

// Kept at this level for the patched row of EE2's own page.
describe("EE2's own poe.ninja row, every window hidden", () => {
  const start = overlayPerTest();

  it(
    'reads about before the price of Prism of Belief and says why, and keeps the bare price of Headhunter, at each scale',
    async (test) => {
      const run = await start({ test, game: 'poe2' }, JSON.stringify(okResponse()), {
        'GET /ninja/ee2/namespace-map': json(namespaces()),
        'GET /ninja/ee2/overview': json(overview()),
      });
      const { cdp } = run;
      const belt = readFixture('packages/game-data/test/fixtures/poe2/tfx/belt-unique.txt');
      // The row is read once an item, so the overview is in before the first one looked at: the title bar shows its rate.
      await cdp.evaluate(deliver(copyItemEvent(belt)));
      await vi.waitFor(
        async () => {
          expect(await cdp.evaluate("document.querySelector('#price-window').innerText")).toContain(
            '357',
          );
        },
        { timeout: START_MS, interval: 25 },
      );
      const seen: object[] = [];
      for (const at of SCALES) {
        await toScale(cdp, at);
        for (const { name, text, price } of [
          { name: 'prism', text: PRISM, price: '1.1 ×' },
          { name: 'headhunter', text: belt, price: '21 ×' },
        ]) {
          await cdp.evaluate(deliver(copyItemEvent(text)));
          await waitOk(cdp);
          const row = await waitShown(
            cdp,
            { expression: rowOf(price), schema: RowSchema },
            (shown) => {
              expect(shown?.text ?? '').toContain(price);
            },
          );
          expectDrawn(await run.capture(`trend-${name}-${String(at.scale)}`));
          seen.push({ scale: at.scale, name, ...row });
        }
      }

      expect(seen).toEqual(
        SCALES.flatMap(({ scale }) => [
          { scale, name: 'prism', text: 'about 1.1 ×', title: LINES_VARY_TIP },
          { scale, name: 'headhunter', text: '21 ×', title: null },
        ]),
      );
      await expectNothingShown(run);
    },
    loadScaledMs(240_000),
  );
});
