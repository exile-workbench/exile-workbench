// @layer e2e. S6 R39-R41, AC40-AC42, the built overlay of both games hidden on a fake daemon, its filter fields used by
// key and mouse events of the DevTools protocol (no real key is pressed): a decimal comma is a decimal point, Enter
// searches with whatever number stands in the field, and Tab only moves while typing or a click turns a filter on.
import { loadScaledMs, readFixture } from '@exile-workbench/config/testing';
import { describe, it, vi } from 'vitest';
import { z } from 'zod';
import type { FakeHandler } from '../fake-daemon.ts';
import { copyItemEvent, deliver, type Cdp } from './cdp-client.ts';
import { START_MS } from './overlay-app.ts';
import {
  GAMES,
  okResponse,
  overlayPerTest,
  pressKey,
  waitOk,
  type RunningTest,
} from './scenario-support.ts';
import { ROWS, tradeListings } from './trade-listings.ts';

const TEST_MS = loadScaledMs(120_000);
const WAIT = { timeout: START_MS, interval: 25 } as const;
const FIELDS = `[...document.querySelectorAll('#price-window form input[type=number]')].filter((e) => e.checkVisibility())`;
const State = z.object({ ticked: z.number(), values: z.array(z.string()) });
const STATE = `({ ticked: document.querySelectorAll('#price-window form .fa-check-square').length, values: ${FIELDS}.map((e) => e.value) })`;
const stateOf = async (cdp: Cdp) => State.parse(await cdp.evaluate(STATE));

const type = async (cdp: Cdp, text: string): Promise<void> => {
  for (const char of text) {
    await cdp.send('Input.dispatchKeyEvent', { type: 'char', text: char });
  }
};
const focusField = async (cdp: Cdp, index: number): Promise<void> => {
  await cdp.evaluate(`${FIELDS}[${String(index)}].focus()`);
};
const clickField = async (cdp: Cdp, index: number): Promise<void> => {
  const at = z
    .object({ x: z.number(), y: z.number() })
    .parse(
      await cdp.evaluate(
        `(() => { const r = ${FIELDS}[${String(index)}].getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`,
      ),
    );
  for (const kind of ['mousePressed', 'mouseReleased']) {
    await cdp.send('Input.dispatchMouseEvent', {
      type: kind,
      ...at,
      button: 'left',
      clickCount: 1,
    });
  }
};

// Kept at this level for how Chromium's number field takes a comma, a caret and Tab in the patched pages.
describe.each(GAMES)('the filters of $game', { concurrent: true }, ({ game, file, search }) => {
  const start = overlayPerTest();
  const opened = async (test: RunningTest) => {
    const asked: string[] = [];
    const listings = tradeListings();
    const listing: FakeHandler = async (request) => {
      asked.push(request.body);
      return listings[search](request);
    };
    const { cdp } = await start({ test, game }, JSON.stringify(okResponse()), {
      ...listings,
      [search]: listing,
    });
    await cdp.evaluate(deliver(copyItemEvent(readFixture(file))));
    await waitOk(cdp);
    return { cdp, asked };
  };

  it(
    'a comma typed or pasted into a number is its decimal point, and Enter searches with a decimal and with a number outside the range',
    async (test) => {
      const { expect } = test;
      const { cdp, asked } = await opened(test);
      await clickField(cdp, 0);
      await type(cdp, '4,5');
      expect((await stateOf(cdp)).values[0]).toBe('4.5');
      await pressKey(cdp, 'Enter');
      await vi.waitFor(() => {
        expect(asked.at(-1)).toContain('"min":4.5');
      }, WAIT);
      // The first answer carries the limits; before it the renderer allows itself one search in 5 s.
      await vi.waitFor(async () => {
        expect(await cdp.evaluate(`${ROWS}.length`)).toBeGreaterThan(0);
      }, WAIT);

      // Back into the field: the first click selects what stands in it.
      await cdp.evaluate('document.activeElement.blur()');
      await clickField(cdp, 0);
      await cdp.send('Input.insertText', { text: '99999,25' });
      expect((await stateOf(cdp)).values[0]).toBe('99999.25');
      await pressKey(cdp, 'Enter');
      await vi.waitFor(() => {
        expect(asked.at(-1)).toContain('"min":99999.25');
      }, WAIT);
      expect(asked).toHaveLength(2);
    },
    TEST_MS,
  );

  it(
    'Tab walks the fields and changes nothing; a typed number and a click each turn their filter on',
    async (test) => {
      const { expect } = test;
      const { cdp } = await opened(test);
      const before = await stateOf(cdp);
      await focusField(cdp, 0);
      for (let i = 0; i < 12; i += 1) {
        await pressKey(cdp, 'Tab');
      }
      expect(await stateOf(cdp)).toEqual(before);

      const off = z
        .number()
        .parse(
          await cdp.evaluate(
            `${FIELDS}.findIndex((e) => e.closest('form > div').querySelector('.fa-check-square') === null)`,
          ),
        );
      expect(off).toBeGreaterThanOrEqual(0);
      await focusField(cdp, off);
      await type(cdp, '7');
      expect((await stateOf(cdp)).ticked).toBe(before.ticked + 1);
      // The next filter that is off, by a click on its minimum.
      await cdp.evaluate(
        `${FIELDS}.find((e) => e.closest('form > div').querySelector('.fa-check-square') === null).scrollIntoView({ block: 'center' })`,
      );
      const next = z
        .number()
        .parse(
          await cdp.evaluate(
            `${FIELDS}.findIndex((e) => e.closest('form > div').querySelector('.fa-check-square') === null)`,
          ),
        );
      await clickField(cdp, next);
      expect((await stateOf(cdp)).ticked).toBe(before.ticked + 2);
    },
    TEST_MS,
  );

  it(
    'a second click puts the caret where it lands, and a click in an emptied field leaves it empty',
    async (test) => {
      const { expect } = test;
      const { cdp } = await opened(test);
      const maximum = z
        .number()
        .parse(await cdp.evaluate(`${FIELDS}.findIndex((e) => e.placeholder === 'max')`));
      await clickField(cdp, maximum);
      expect((await stateOf(cdp)).values[maximum]).toBe('');

      await clickField(cdp, 0);
      await type(cdp, '1234');
      await clickField(cdp, 0);
      await type(cdp, '5');
      // Typed into the number, not over it.
      expect((await stateOf(cdp)).values[0]).toMatch(/^(?=.*5)\d{5}$/u);
    },
    TEST_MS,
  );
});
