// @layer e2e. S6 R53, AC57: the built PoE2 overlay, every window hidden, on the fake daemon: the Waystones widget opens from EE2's menu, its two deadly entries follow the build with their facts under the name, and in every state it stands inside the window with nothing cut.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import { WaystoneDangersSchema, type WaystoneDangers } from '@exile-workbench/contracts/pob';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createClock } from '../../src/adapters/clock.ts';
import { deliver, type Cdp } from './cdp-client.ts';
import { e2ePaths, START_MS } from './overlay-app.ts';
import {
  expectDrawn,
  expectNothingShown,
  okResponse,
  overlayPerTest,
  toLowWindow,
  waitShown,
} from './scenario-support.ts';

const TEST_MS = loadScaledMs(240_000);
const ROUTE = 'GET /pob/waystone/dangers';

type Ok = Extract<WaystoneDangers, { status: 'ok' }>;

/** What the daemon measured on a level 65 Stormweaver, imported an hour ago. */
const measured = (): Ok => {
  const file = join(e2ePaths().overlay, 'test', 'fixtures', 'waystone-dangers-stormweaver.json');
  const read = parseJson(readFileSync(file, 'utf8'), WaystoneDangersSchema, 'WaystoneDangers');
  if (!read.ok || read.value.status !== 'ok') {
    throw new Error('the measured dangers do not parse');
  }
  const importedAt = new Date(createClock().nowMs() - 3_600_000).toISOString();
  return { ...read.value, build: { ...read.value.build, importedAt } };
};

/** Every modifier over 25 %: more than the search box takes. */
const everyOne = (): Ok => {
  const dangers = measured();
  return {
    ...dangers,
    modifiers: dangers.modifiers.map((one, at) => ({ ...one, hitsLostPct: 26 + at })),
  };
};

const FOCUS = deliver(
  JSON.stringify({ name: 'MAIN->OVERLAY::focus-change', payload: { game: false, overlay: true } }),
);
const OPEN = `(() => {
  const button = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Waystones' && b.checkVisibility());
  button?.click();
  return button !== undefined;
})()`;

const Seen = z
  .object({
    /** Name and notes of the deadly entry and of the one without them, top down. */
    lines: z.array(z.string()),
    safe: z.array(z.string()),
    entries: z.number(),
    inside: z.boolean(),
    cut: z.array(z.string()),
  })
  .nullable();

const SEEN = `(() => {
  const at = [...document.querySelectorAll('[id^="widget-"] button')].filter((b) => b.checkVisibility());
  const deadly = at.find((b) => /^Deadly/.test(b.textContent.trim()));
  const safe = at.find((b) => /^No deadly/.test(b.textContent.trim()));
  if (!deadly || !safe) return null;
  const linesOf = (b) => [...b.children].map((e) => e.textContent.trim());
  const list = deadly.parentElement;
  const box = list.parentElement.getBoundingClientRect();
  return {
    lines: linesOf(deadly),
    safe: linesOf(safe),
    entries: list.children.length,
    inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
    cut: [...list.querySelectorAll('button, span')].filter((e) => e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.trim()),
  };
})()`;

// EE2 stores its config when the page loses the focus. The ready searches join a stored config, so the page loads twice.
const STORE = `(async () => {
  window.dispatchEvent(new Event('blur'));
  const config = await (await fetch('/config')).text();
  return config.includes('price-suggest-quick');
})()`;

const until = async (cdp: Cdp, expression: string, before?: string): Promise<void> => {
  await vi.waitFor(
    async () => {
      if (before !== undefined) {
        await cdp.evaluate(before);
      }
      expect(await cdp.evaluate(expression)).toBe(true);
    },
    { timeout: START_MS, interval: 25 },
  );
};

/** The page as a new start draws it, the Waystones widget opened from the menu: it asks for the dangers anew. */
const reopen = async (cdp: Cdp): Promise<void> => {
  await cdp.evaluate('location.reload()');
  await until(cdp, OPEN, FOCUS);
};

const openWaystones = async (cdp: Cdp): Promise<void> => {
  await until(cdp, STORE);
  await reopen(cdp);
};

const seenWith = async (cdp: Cdp, line: string) =>
  waitShown(cdp, { expression: SEEN, schema: Seen }, (seen) => {
    expect(seen?.lines).toContain(line);
  });

/** The longest notes and the shortest. */
const MORE = [
  {
    name: 'deadly-too-many',
    dangers: everyOne,
    line: '25 dangers are not measured',
    safe: [
      'No deadly mods',
      'Fixed list: the 19 modifiers deadly for your build do not fit the search box',
    ],
  },
  {
    name: 'deadly-no-build',
    dangers: (): WaystoneDangers => ({ status: 'no-build' }),
    line: 'Fixed list. Load your PoE2 character for your own.',
    safe: ['No deadly mods', 'Fixed list. Load your PoE2 character for your own.'],
  },
] as const;

// Kept at this level for the patched menu of EE2 and the widget's box; the words are deadly-search.test.ts's.
describe('the deadly stash search in the built overlay, every window hidden', () => {
  const start = overlayPerTest();

  it(
    'stands on the fixed list while the build is measured, then on the build, in a low window too',
    async (test) => {
      const state: { dangers: WaystoneDangers; asks: number } = {
        dangers: { status: 'measuring', done: 8, all: 19 },
        asks: 0,
      };
      const run = await start({ test, game: 'poe2' }, JSON.stringify(okResponse()), {
        [ROUTE]: () => {
          state.asks += 1;
          return { status: 200, body: JSON.stringify(state.dangers) };
        },
      });
      expect(state.asks).toBe(0);
      await openWaystones(run.cdp);
      const waiting = await seenWith(run.cdp, 'Fixed list until your build is measured, 8 of 19');
      expectDrawn(await run.capture('deadly-measuring'));
      expect(waiting).toMatchObject({ entries: 12, inside: true, cut: [] });
      expect(waiting?.lines[0]).toBe('Deadly mods: avoid');

      state.dangers = measured();
      const mine = await seenWith(run.cdp, 'Stormweaver, Ember Fusillade, level 65');
      expectDrawn(await run.capture('deadly-build'));
      expect(mine).toEqual({
        lines: [
          'Deadly for your build',
          'Stormweaver, Ember Fusillade, level 65',
          '1 modifier costs 25% of its hits or more',
          '25 dangers are not measured',
          '3 curses are measured at their lowest level',
        ],
        safe: [
          'No deadly mods for your build',
          'Stormweaver, Ember Fusillade, level 65',
          'Without the 1 modifier that costs 25% of its hits or more',
          '25 dangers are not measured',
          '3 curses are measured at their lowest level',
        ],
        ...{ entries: 12, inside: true, cut: [] },
      });

      await toLowWindow(run.cdp);
      expectDrawn(await run.capture('deadly-low'));
      expect(await seenWith(run.cdp, 'Deadly for your build')).toEqual(mine);

      // The words of these are deadly-search.test.ts's.
      for (const { name, dangers, line, safe } of MORE) {
        state.dangers = dangers();
        await reopen(run.cdp);
        const seen = await waitShown(run.cdp, { expression: SEEN, schema: Seen }, (now) => {
          expect(now).toMatchObject({ safe });
        });
        expectDrawn(await run.capture(name));
        expect(seen?.lines, name).toContain(line);
        expect(seen, name).toMatchObject({ inside: true, cut: [] });
      }
      await expectNothingShown(run);
    },
    TEST_MS,
  );
});
