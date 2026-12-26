// @layer e2e. S6 R42-R45, AC42-AC45, S20 R27, the built overlay of both games hidden on a fake daemon: the keyboard's place is
// visible and stays in the window after a search, the leagues box goes once the list can be read, a broken answer of the
// trade site is a sentence and is asked for again, and a search nobody waits for reads no listing.
import { loadScaledMs, readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it, vi } from 'vitest';
import type { FakeHandler } from '../fake-daemon.ts';
import { copyItemEvent, deliver, type Cdp } from './cdp-client.ts';
import { START_MS } from './overlay-app.ts';
import {
  GAMES,
  pressKey,
  expectDrawn,
  okResponse,
  overlayPerTest,
  waitOk,
  type RunningTest,
} from './scenario-support.ts';
import { hurried } from './wrapper-main.ts';
import { json, listingOf, ROWS, SEARCH_CLICK, tradeListings } from './trade-listings.ts';

const TEST_MS = loadScaledMs(120_000);
const idsOf = (path: string): string => /fetch\/([^?]*)/u.exec(path)?.[1] ?? '';
const WAIT = { timeout: START_MS, interval: 25 } as const;
const TEXT = "document.querySelector('#price-window').innerText";
const pressItem = async (cdp: Cdp, text: string): Promise<void> => {
  await cdp.evaluate(deliver(copyItemEvent(text)));
};
const SEARCH_BUTTON =
  "[...document.querySelectorAll('#price-window button')].find((x) => x.textContent.trim() === 'Search')";
/**
 * Waits until the page has taken the answer of its own search, then sends one listing read of the test's by the same way: a
 * read the window sent for that answer arrives before it.
 */
const probeFetch = async (cdp: Cdp): Promise<void> => {
  const SEARCHED =
    "performance.getEntriesByType('resource').findLast((e) => /\\/search\\//u.test(e.name))?.name";
  await vi.waitFor(async () => {
    expect(await cdp.evaluate(SEARCHED)).toBeTypeOf('string');
  }, WAIT);
  await cdp.evaluate(
    `fetch(${SEARCHED}.replace(/search\\/.*/u, 'fetch/probe?query=q1')).then((r) => r.text())`,
  );
};
const CLOSE = deliver(
  JSON.stringify({
    name: 'MAIN->OVERLAY::focus-change',
    payload: { game: true, overlay: false, usingHotkey: false },
  }),
);

// Kept at this level for the focus and the calls of the patched EE2 and APT pages; the panel's words are the unit tests of packages/price-panel.
describe.each(GAMES)('the price window of $game in use', { concurrent: true }, (g) => {
  const start = overlayPerTest();
  const item = readFixture(g.file);
  const opened = async (test: RunningTest, extra: Readonly<Record<string, FakeHandler>>) => {
    const run = await start({ test, game: g.game }, JSON.stringify(okResponse()), {
      ...tradeListings(),
      ...extra,
    });
    const { cdp } = run;
    await pressItem(cdp, item);
    await waitOk(cdp);
    return run;
  };

  it(
    'the button the keyboard stands on has an outline, and after Enter on Search the keyboard stays in the window',
    async (test) => {
      const { expect } = test;
      const run = await opened(test, {});
      const { cdp } = run;
      await pressKey(cdp, 'Tab');
      await cdp.evaluate(`${SEARCH_BUTTON}.focus()`);
      expect(
        await cdp.evaluate(
          `(() => { const s = getComputedStyle(${SEARCH_BUTTON}); return s.outlineStyle + ' ' + s.outlineWidth; })()`,
        ),
      ).toMatch(/^solid (?:1\.[5-9]|[2-9])/u);
      expectDrawn(await run.capture(`focus-${g.game}`));

      await pressKey(cdp, 'Enter');
      await vi.waitFor(async () => {
        expect(await cdp.evaluate(`${ROWS}.length`)).toBeGreaterThan(4);
      }, WAIT);
      expect(
        await cdp.evaluate(
          "document.activeElement !== document.body && document.querySelector('#price-window').contains(document.activeElement)",
        ),
      ).toBe(true);
    },
    TEST_MS,
  );

  it(
    'the leagues box goes seconds after the list can be read again, not at the next minute',
    async (test) => {
      const { expect } = test;
      const down = { now: true };
      // The list is asked for again every 5 s and, by the league's own clock, every minute: only the first wait is cut.
      const pageScript = hurried('setTimeout', 5000);
      const { cdp } = await start(
        { test, game: g.game, pageScript },
        JSON.stringify(okResponse()),
        {
          [g.leagues]: () =>
            down.now ? { status: 502, body: '{"ok":false}' } : { status: 200, body: g.list },
        },
      );
      await pressItem(cdp, item);
      await vi.waitFor(async () => {
        expect(await cdp.evaluate(TEXT)).toContain('Failed to load leagues');
      }, WAIT);
      down.now = false;
      await vi.waitFor(
        async () => {
          expect(await cdp.evaluate(TEXT)).not.toContain('Failed to load leagues');
        },
        { timeout: loadScaledMs(10_000), interval: 25 },
      );
    },
    TEST_MS,
  );

  it(
    'a broken answer of the trade site is a plain sentence and is not kept: Retry asks again and lists, and a currency search never answered says so',
    async (test) => {
      const { expect } = test;
      const answers = ['{"id":"q1","resu', '{}'];
      const good = tradeListings()[g.search];
      const asked: string[] = [];
      const { cdp, capture } = await opened(test, {
        [g.search]: async (request) => {
          asked.push(request.body);
          const broken = answers.shift();
          const whole = await good(request);
          return broken === undefined ? whole : { ...whole, body: broken };
        },
        [g.exchange]: () => ({ status: 502, body: '{"error":{"code":1,"message":"network"}}' }),
      });
      await cdp.evaluate(SEARCH_CLICK);
      for (const count of [1, 2]) {
        await vi.waitFor(async () => {
          expect(asked).toHaveLength(count);
          expect(await cdp.evaluate(TEXT)).toContain(
            'The trade site sent an answer that could not be read: search again.',
          );
        }, WAIT);
        expect(await cdp.evaluate(TEXT)).not.toMatch(/Error:|JSON|properties/u);
        expectDrawn(await capture(`trade-error-${g.game}`));
        await cdp.evaluate(
          "[...document.querySelectorAll('#price-window button')].find((x) => x.textContent.trim() === 'Retry').click()",
        );
      }
      await vi.waitFor(async () => {
        expect(await cdp.evaluate(`${ROWS}.length`)).toBeGreaterThan(4);
      }, WAIT);
      expect(asked).toHaveLength(3);

      // The currency search has a list of its own, which says a failure the same way.
      await pressItem(cdp, readFixture(g.currency));
      await vi.waitFor(async () => {
        expect(await cdp.evaluate(`${ROWS}.length`)).toBe(0);
      }, WAIT);
      await waitOk(cdp);
      await cdp.evaluate(SEARCH_CLICK);
      await vi.waitFor(async () => {
        expect(await cdp.evaluate(TEXT)).toContain('The trade site cannot be reached');
      }, WAIT);
    },
    TEST_MS,
  );

  it.for(['the window closes', 'the next item comes'])(
    'a search still out when %s reads no listing',
    { timeout: TEST_MS },
    async (what, test) => {
      const { expect } = test;
      const held = Promise.withResolvers<undefined>();
      const good = tradeListings();
      const seen: { searches: number; fetches: string[] } = { searches: 0, fetches: [] };
      const { cdp } = await opened(test, {
        [g.search]: async (request) => {
          seen.searches += 1;
          await held.promise;
          return good[g.search](request);
        },
        [g.fetch]: async (request) => {
          seen.fetches.push(idsOf(request.path));
          return good[g.fetch](request);
        },
      });
      await cdp.evaluate(SEARCH_CLICK);
      await vi.waitFor(() => {
        expect(seen.searches).toBe(1);
      }, WAIT);
      if (what === 'the window closes') {
        await cdp.evaluate(CLOSE);
        await vi.waitFor(async () => {
          expect(
            await cdp.evaluate(
              "document.querySelector('#price-window')?.checkVisibility() ?? false",
            ),
          ).toBe(false);
        }, WAIT);
      } else {
        await pressItem(cdp, item.replace(g.name, 'Grim Loop'));
        await vi.waitFor(async () => {
          expect(await cdp.evaluate(`${SEARCH_BUTTON} !== undefined`)).toBe(true);
        }, WAIT);
      }
      held.resolve(undefined);
      await probeFetch(cdp);
      expect(seen.fetches).toEqual(['probe']);
    },
  );

  it(
    'a window closed while its listings load reads no more of them',
    async (test) => {
      const { expect } = test;
      const held = Promise.withResolvers<undefined>();
      const ids = Array.from({ length: 100 }, (_, i) => `s${String(i)}`);
      const seen: string[] = [];
      const { cdp } = await opened(test, {
        [g.search]: json({ id: 'q1', result: ids, total: ids.length }),
        // One seller has them all, so the window reads on for ten groups.
        [g.fetch]: async (request) => {
          const asked = idsOf(request.path);
          seen.push(asked);
          if (asked.startsWith('s20')) {
            await held.promise;
          }
          return json({ result: asked.split(',').map((id) => listingOf(id, 'one')) })(request);
        },
      });
      await cdp.evaluate(SEARCH_CLICK);
      await vi.waitFor(() => {
        expect(seen).toHaveLength(3);
      }, WAIT);
      await cdp.evaluate(CLOSE);
      await vi.waitFor(async () => {
        expect(
          await cdp.evaluate("document.querySelector('#price-window')?.checkVisibility() ?? false"),
        ).toBe(false);
      }, WAIT);
      held.resolve(undefined);
      await vi.waitFor(async () => {
        expect(
          await cdp.evaluate(
            "performance.getEntriesByType('resource').filter((e) => /fetch\\/s20/u.test(e.name)).length",
          ),
        ).toBe(1);
      }, WAIT);
      await probeFetch(cdp);
      expect(seen.slice(3)).toEqual(['probe']);
    },
    TEST_MS,
  );
});
