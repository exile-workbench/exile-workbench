// @layer e2e. S20 R29-R31, AC22, AC24: the built PoE2 overlay, every window hidden, on the fake daemon: My Market opens from EE2's menu over the daemon's stored rows, stands inside the window with nothing cut, and says in one sentence that nothing is listed or that the price service does not answer.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  emptyAnswer,
  shopAnswer,
  shopItems,
  statusAnswer,
} from '../../src/poe2-panel/my-market/my-market-answer.testkit.ts';
import { deliver, type Cdp } from './cdp-client.ts';
import { START_MS } from './overlay-app.ts';
import {
  expectDrawn,
  expectNothingShown,
  okResponse,
  overlayPerTest,
  toLowWindow,
  waitShown,
} from './scenario-support.ts';
import { json } from './trade-listings.ts';

const TEST_MS = loadScaledMs(240_000);

// The overlay gets the focus as main says it does, then the menu's own button is clicked.
const FOCUS = deliver(
  JSON.stringify({ name: 'MAIN->OVERLAY::focus-change', payload: { game: false, overlay: true } }),
);
const OPEN = `(() => {
  const button = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'My Market' && b.checkVisibility());
  button?.click();
  return button !== undefined;
})()`;

const Seen = z.object({
  note: z.string().nullable(),
  rows: z.number(),
  busy: z.string(),
  inside: z.boolean(),
  /** Cells whose text is wider than their box, the item's name apart (it ends in an ellipsis). */
  cut: z.array(z.string()),
});

// The content's box: the section around it ends at the window's edge whatever stands in it.
const SEEN = `(() => {
  const w = document.querySelector('.ew-my-market');
  const note = w?.querySelector('.ew-mm-note')?.textContent.trim() ?? null;
  const box = w?.firstElementChild?.getBoundingClientRect();
  const cells = [...(w?.querySelectorAll('.ew-mm-row > [role="cell"]:not(:first-child)') ?? [])];
  return {
    note,
    busy: w?.querySelector('button')?.getAttribute('aria-disabled') ?? '',
    rows: w?.querySelectorAll('.ew-mm-row').length ?? 0,
    inside: box !== undefined && box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight && box.width > 0,
    cut: cells.filter((c) => c.scrollWidth > c.clientWidth + 1 || c.scrollHeight > c.clientHeight + 1).map((c) => c.textContent),
  };
})()`;

const readSeen = async (cdp: Cdp, state: Partial<z.infer<typeof Seen>>) =>
  waitShown(cdp, { expression: SEEN, schema: Seen }, (seen) => {
    expect(seen).toMatchObject({ ...state, busy: 'false' });
  });

const openMarket = async (cdp: Cdp): Promise<void> => {
  await cdp.evaluate(FOCUS);
  await vi.waitFor(
    async () => {
      expect(await cdp.evaluate(OPEN)).toBe(true);
    },
    { timeout: START_MS, interval: 25 },
  );
};

const OFF = statusAnswer({ off: ['shop-watch-poe2', 'market-watch-poe2'] });
const SAYS_OFF =
  "document.querySelector('.ew-mm-off')?.textContent.includes('Shop watch is off, so new listings are not read.') ?? false";
const NOTE = "document.querySelector('.ew-mm-note')?.textContent.trim() ?? ''";

/** What the daemon answers next, and what the widget then shows. Its words are my-market-widget.test.ts's. */
const STATES = [
  {
    name: 'filled',
    status: statusAnswer(),
    rows: json(shopAnswer()),
    count: 12,
    off: false,
    note: '',
  },
  { name: 'off-rows', status: OFF, rows: json(shopAnswer()), count: 12, off: true, note: '' },
  {
    name: 'off-empty',
    status: OFF,
    rows: json(emptyAnswer()),
    ...{ count: 0, off: true, note: 'no PoE2 listing tracked in this league' },
  },
  {
    name: 'empty',
    status: statusAnswer(),
    rows: json(emptyAnswer()),
    ...{ count: 0, off: false, note: 'no PoE2 listing tracked in this league' },
  },
  {
    // The fake daemon's 502 comes through main, and reads as a service that does not answer.
    name: 'no-answer',
    status: statusAnswer(),
    rows: () => ({ status: 502, body: '' }),
    ...{ count: 0, off: false, note: 'The price service does not answer' },
  },
] as const;

describe('My Market in the built overlay, every window hidden', () => {
  const start = overlayPerTest();

  // Only the window shows that each state stands inside it with no cell cut.
  it(
    'opens from the menu with every listing, in a low window too, and each Refresh draws the next state inside the window, no cell cut',
    async (test) => {
      const answer: { now: (typeof STATES)[number] } = { now: STATES[0] };
      const run = await start({ test, game: 'poe2' }, JSON.stringify(okResponse()), {
        ['GET /status']: async (request) => json(answer.now.status)(request),
        ['GET /my-market*']: async (request) => answer.now.rows(request),
        'GET /hub/data/my-market/items*': json(shopItems()),
      });
      const { cdp } = run;
      await openMarket(cdp);
      for (const state of STATES) {
        const { name, count, off, note } = state;
        answer.now = state;
        if (name !== 'filled') {
          await cdp.evaluate("document.querySelector('.ew-my-market button').click()");
        }
        await vi.waitFor(
          async () => {
            expect(await cdp.evaluate(NOTE)).toContain(note);
            expect(await cdp.evaluate(SAYS_OFF)).toBe(off);
          },
          { timeout: START_MS, interval: 25 },
        );
        const seen = await readSeen(cdp, { rows: count });
        // A hidden page runs no transition: the button would keep its busy colour in the capture.
        await cdp.evaluate('document.getAnimations().forEach((a) => { a.finish(); })');
        expectDrawn(await run.capture(`my-market-${name}`));
        expect(seen, name).toMatchObject({ inside: true, cut: [] });
        if (name === 'filled') {
          expect(seen.note).toBeNull();
          // The smallest game window: the list scrolls inside the widget.
          await toLowWindow(cdp);
          expectDrawn(await run.capture('my-market-low'));
          expect(Seen.parse(await cdp.evaluate(SEEN))).toEqual(seen);
        }
      }
      await expectNothingShown(run);
    },
    TEST_MS,
  );
});
