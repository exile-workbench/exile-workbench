// Draws price cards one after another in the hidden PoE2 overlay, in the quick widget and in the price window at 1080p scaled
// 100, 150 and 225 %, keeps a capture of each and names anything cut. Exports shootCards, CardShot.
import { readFixture } from '@exile-workbench/config/testing';
import { expect, vi } from 'vitest';
import { z } from 'zod';
import { copyItemEvent, deliver } from './cdp-client.ts';
import { START_MS } from './overlay-app.ts';
import {
  expectDrawn,
  expectNothingShown,
  type overlayPerTest,
  type RunningTest,
} from './scenario-support.ts';

const ITEMS = 'packages/game-data/test/fixtures/poe2/tfx' as const;

/** An answer, the unique buttons it draws and a text no other card of the run has. */
export type CardShot = {
  readonly name: string;
  readonly body: object;
  readonly buttons: number;
  readonly shows: string;
};

const PLACES = [
  { place: 'quick', root: '.ew-quick', at: { width: 1920, height: 1080, scale: 100 } },
  { place: 'window', root: '#price-window', at: { width: 1920, height: 1080, scale: 100 } },
  { place: 'window', root: '#price-window', at: { width: 1280, height: 720, scale: 150 } },
  { place: 'window', root: '#price-window', at: { width: 853, height: 480, scale: 225 } },
  { place: 'quick', root: '.ew-quick', at: { width: 853, height: 480, scale: 225 } },
] as const;

const Card = z.object({ text: z.string(), buttons: z.number(), cut: z.array(z.string()) });
/** The card's words, its unique buttons, and every element past the card's edge, wider than its box or, as a unique, refresh or retry button, under 24 px. An amount's hover fill (2 px past its digits, amount-recipe.ts) is taken away while it measures. */
const cardIn = (root: string): string => `(() => {
  const p = document.querySelector(${JSON.stringify(`${root} .ew-price-panel`)});
  if (p === null || !p.checkVisibility()) return { text: '', buttons: 0, cut: [] };
  const amounts = [...p.querySelectorAll('.ew-amount')];
  for (const a of amounts) { a.style.marginInline = '0'; a.style.paddingInline = '0'; }
  const box = p.getBoundingClientRect();
  const isCut = (e) => { const r = e.getBoundingClientRect(); return r.right > box.right + 0.5 || (e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1) || (e.matches('.ew-candidate, .ew-refresh, .ew-retry') && r.height < 24); };
  const cut = [...p.querySelectorAll('*')].filter(isCut).map((e) => e.tagName + '.' + e.className);
  for (const a of amounts) { a.style.marginInline = ''; a.style.paddingInline = ''; }
  return { text: p.textContent, buttons: p.querySelectorAll('.ew-candidate').length, cut };
})()`;

/** Makes the words of the card's first chip 2 px wider than their box: the least cut the probe must see. */
const cutChip = (root: string): string => `(() => {
  const chip = document.querySelector(${JSON.stringify(`${root} .ew-status > span`)});
  Object.assign(chip.style, { display: 'inline-block', boxSizing: 'content-box', padding: '0', whiteSpace: 'nowrap', overflow: 'hidden' });
  chip.style.width = chip.scrollWidth - 2 + 'px';
  return chip.scrollWidth - chip.clientWidth;
})()`;

/** Starts the PoE2 overlay by the file's `start` and draws each card in each place: how many captures `<prefix>-<place>-<scale>-<card>` it kept, and what was cut on which. */
export const shootCards = async (
  test: RunningTest,
  start: ReturnType<typeof overlayPerTest>,
  { prefix, cards }: { readonly prefix: string; readonly cards: readonly CardShot[] },
): Promise<{ readonly shots: number; readonly cut: readonly string[] }> => {
  const next = { body: '' };
  const cut: string[][] = [];
  const run = await start({ test, game: 'poe2' }, '', {
    ['POST /price']: () => ({ status: 200, body: next.body }),
  });
  const { cdp } = run;
  const belt = readFixture(`${ITEMS}/belt-unique-unidentified.txt`);
  // EE2's own chooser of the unique stands in the price window for such a copy, so the window's card is drawn on a rare one.
  const rare = readFixture(`${ITEMS}/ring-rare.txt`);
  for (const { place, root, at } of PLACES) {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      ...{ width: at.width, height: at.height },
      ...{ deviceScaleFactor: at.scale / 100, mobile: false },
    });
    const x = z.number().parse(await cdp.evaluate('window.screenX')) + 10;
    const press = (): string =>
      place === 'quick'
        ? copyItemEvent(belt, { target: 'price-suggest-quick', x, y: 300 })
        : copyItemEvent(rare);
    for (const { name, body, buttons, shows } of cards) {
      next.body = JSON.stringify(body);
      await cdp.evaluate(deliver(press()));
      const card = await vi.waitFor(
        async () => {
          const read = Card.parse(await cdp.evaluate(cardIn(root)));
          expect(read.text).toContain(shows);
          expect(read.buttons).toBe(buttons);
          return read;
        },
        { timeout: START_MS, interval: 25 },
      );
      const shot = `${prefix}-${place}-${String(at.scale)}-${name}`;
      const taken = await run.capture(shot);
      // A card that went away under the capture is told from a page that did not paint.
      expect(Card.parse(await cdp.evaluate(cardIn(root))).text, shot).toContain(shows);
      expectDrawn(taken);
      cut.push(card.cut.map((element) => `${shot}: ${element}`));
    }
  }
  const { root } = PLACES[PLACES.length - 1] ?? PLACES[0];
  expect(await cdp.evaluate(cutChip(root))).toBe(2);
  expect(Card.parse(await cdp.evaluate(cardIn(root))).cut, 'a chip cut by 2 px').toHaveLength(1);
  await expectNothingShown(run);
  return { shots: cut.length, cut: cut.flat() };
};
