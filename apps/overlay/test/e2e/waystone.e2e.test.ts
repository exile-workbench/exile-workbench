// @layer e2e. S20 R32, AC29: the built PoE2 overlay, every window hidden, on the fake daemon: the quick widget over a copied waystone draws the card under the price in every state, inside the game's window and with nothing cut.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import {
  WaystoneDangerSchema,
  type WaystoneDanger,
  type WaystoneModifier,
} from '@exile-workbench/contracts/pob';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createClock } from '../../src/adapters/clock.ts';
import { copyItemEvent, deliver, type Cdp } from './cdp-client.ts';
import { e2ePaths } from './overlay-app.ts';
import {
  expectDrawn,
  expectNothingShown,
  okResponse,
  overlayPerTest,
  SCALES,
  toLowWindow,
  toScale,
  waitShown,
  type RunningTest,
} from './scenario-support.ts';

const TEST_MS = loadScaledMs(240_000);
const HOUR_MS = 3_600_000;
const ROUTE = 'POST /pob/waystone';
const FIXTURES = join('packages', 'game-data', 'test', 'fixtures', 'poe2', 'tfx');
const lost = (line: string, ...[hits = 0, damage = 0, recovery = 0]: readonly number[]) =>
  ({
    ...{ kind: 'measured', line },
    ...{ hitsLostPct: hits, damageLostPct: damage, recoveryLostPct: recovery },
  }) satisfies WaystoneModifier;

/** The longest list the game rolls, in its own words and with every kind of row. */
const FULL = [
  lost('Monsters deal 24(20-24)% of Damage as Extra Chaos', 32.1),
  lost('24(20-24)% increased Monster Damage', 21.4),
  {
    ...lost(
      'Players are periodically Cursed with Elemental Weakness — Unscalable Value',
      20.8,
      0.4,
    ),
    atLeast: true,
  },
  lost('-10(-10--8)% maximum Player Resistances', 13.2),
  lost(
    'Monsters have 293(260-300)% increased Critical Hit Chance\n+26(26-30)% to Monster Critical Damage Bonus',
    4.1,
  ),
  {
    ...lost('Players are periodically Cursed with Temporal Chains — Unscalable Value', 0, 39.3),
    atLeast: true,
  },
  lost('Monsters have 40(30-40)% increased Elemental Resistances', 0, 21),
  lost('Players have 60(50-60)% less Recovery Rate of Life and Energy Shield', 0, 0, 60),
  { kind: 'not-measured', line: 'Monsters fire 2 additional Projectiles' },
  { kind: 'not-measured', line: 'Monsters inflict 2 Grasping Vines on Hit' },
  { kind: 'no-effect', line: 'Monsters have 59(50-60)% increased Stun Buildup' },
  { kind: 'loot', line: '15(10-15)% increased Rarity of Items found in this Area' },
  { kind: 'loot', line: '20(18-20)% increased Pack Size' },
] as const satisfies readonly WaystoneModifier[];

/** What the daemon's own e2e got of the real Path of Building for a corpus build (apps/daemon, waystone.e2e.test.ts), imported 3 h ago. */
const realAnswer = (): WaystoneDanger => {
  const file = join(e2ePaths().overlay, 'test', 'fixtures', 'waystone-flameblast.json');
  const read = parseJson(readFileSync(file, 'utf8'), WaystoneDangerSchema, 'WaystoneDanger');
  if (!read.ok || read.value.status !== 'ok') {
    throw new Error('the real answer does not parse');
  }
  const importedAt = new Date(createClock().nowMs() - 3 * HOUR_MS).toISOString();
  return { ...read.value, build: { ...read.value.build, importedAt } };
};

const NOTHING = { hitsLostPct: 0, damageLostPct: 0, unmeasured: 0 } as const;

const okOf = (
  modifiers: readonly WaystoneModifier[],
  whole: Extract<WaystoneDanger, { status: 'ok' }>['whole'],
  hoursAgo: number,
): Extract<WaystoneDanger, { status: 'ok' }> => ({
  status: 'ok',
  build: {
    ...{ name: 'Oracle, Comet', level: 92 },
    importedAt: new Date(createClock().nowMs() - hoursAgo * HOUR_MS).toISOString(),
  },
  modifiers,
  whole,
});

const Seen = z
  .object({
    price: z.string(),
    text: z.string(),
    rows: z.number(),
    width: z.number(),
    /** How many right edges the last cells of the rows have, the whole map's included. */
    edges: z.number(),
    /** The same of the marks. */
    marks: z.number(),
    inside: z.boolean(),
    /** The elements whose content is wider than their box, or that end past the widget. */
    cut: z.array(z.string()),
  })
  .nullable();

const SEEN = `(() => {
  const q = document.querySelector('.ew-quick');
  const card = q?.querySelector('.ew-waystone');
  if (!card || !q.checkVisibility()) return null;
  const box = q.getBoundingClientRect();
  return {
    price: q.querySelector('.ew-headline')?.textContent.trim() ?? '',
    text: card.textContent.replace(/\\s+/g, ' ').trim(),
    rows: card.querySelectorAll('.ew-ws-row').length,
    width: Math.round(box.width),
    edges: new Set([...card.querySelectorAll('.ew-ws-row > :last-child')].map((e) => Math.round(e.getBoundingClientRect().right))).size,
    marks: new Set([...card.querySelectorAll('.ew-ws-row [role=cell] > span:first-child:not(:last-child)')].filter((e) => /^(deadly|painful)$/.test(e.textContent)).map((e) => Math.round(e.getBoundingClientRect().right))).size,
    inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
    cut: [...q.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > box.right + 0.5 || (e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1)).map((e) => e.tagName.toLowerCase() + '.' + String(e.className)),
  };
})()`;

/** The last row scrolled up to: whether it stands whole in the window, under the row of the whole map. */
const LAST_ROW = `(() => {
  const rows = [...document.querySelectorAll('.ew-quick .ew-ws-row')];
  rows.at(-1).scrollIntoView({ block: 'end' });
  const [table, whole, last] = [rows[0].closest('.ew-ws-table'), rows[0], rows.at(-1)].map((e) => e.getBoundingClientRect());
  return last.top >= whole.bottom - 1 && last.bottom <= table.bottom + 1 && last.bottom <= innerHeight;
})()`;

const seenOnce = async (cdp: Cdp, text: string) =>
  waitShown(cdp, { expression: SEEN, schema: Seen }, (seen) => {
    expect(seen?.price).toBe('40');
    expect(seen?.text).toContain(text);
  });

const pressOn = async (cdp: Cdp, file: string): Promise<void> => {
  const text = readFileSync(join(e2ePaths().repo, FIXTURES, file), 'utf8');
  const x = z.number().parse(await cdp.evaluate('window.screenX')) + 10;
  await cdp.evaluate(deliver(copyItemEvent(text, { target: 'price-suggest-quick', x, y: 300 })));
};

const WHOLE = { hitsLostPct: 74.6, damageLostPct: 52.3, unmeasured: 2, atLeast: true } as const;

describe.concurrent('a waystone in the quick widget, every window hidden', () => {
  const start = overlayPerTest();
  const startWith = async (
    test: RunningTest,
    danger: () => WaystoneDanger | Promise<WaystoneDanger>,
  ) => {
    const run = await start({ test, game: 'poe2' }, JSON.stringify(okResponse()), {
      [ROUTE]: async () => ({ status: 200, body: JSON.stringify(await danger()) }),
    });
    await pressOn(run.cdp, 'waystone-rare.txt');
    return run;
  };

  it(
    'draws the price while the danger is still out, then the full list, in a low window too',
    async (test) => {
      const { expect } = test;
      const held = Promise.withResolvers<WaystoneDanger>();
      const run = await startWith(test, async () => held.promise);
      const waiting = await seenOnce(run.cdp, 'Measuring what it does to your build...');
      expectDrawn(await run.capture('waystone-measuring'));
      expect(waiting).toMatchObject({ rows: 0, inside: true, cut: [] });

      held.resolve(realAnswer());
      const full = await seenOnce(run.cdp, 'Whole map');
      expectDrawn(await run.capture('waystone-full'));
      expect(full).toMatchObject({ rows: 12, edges: 1, marks: 1, inside: true, cut: [] });
      // The price stays where it was read: the filled card is as wide as the waiting one.
      expect(full?.width).toBe(waiting?.width);

      await toLowWindow(run.cdp);
      expectDrawn(await run.capture('waystone-low'));
      expect(await seenOnce(run.cdp, 'Whole map')).toEqual(full);
      await expectNothingShown(run);
    },
    TEST_MS,
  );

  it(
    'draws the longest list at 100, 150 and 225 %: inside the window, nothing cut, the last row in reach',
    async (test) => {
      const { expect } = test;
      const run = await startWith(test, () => okOf(FULL, WHOLE, 3));
      const seen: unknown[] = [];
      for (const at of SCALES) {
        await toScale(run.cdp, at);
        await pressOn(run.cdp, 'waystone-rare.txt');
        const shown = await seenOnce(run.cdp, '1 without effect');
        expectDrawn(await run.capture(`waystone-longest-${String(at.scale)}`));
        const lastInReach: unknown = await run.cdp.evaluate(LAST_ROW);
        seen.push({ scale: at.scale, inside: shown?.inside, cut: shown?.cut, lastInReach });
      }

      expect(seen).toEqual(
        SCALES.map(({ scale }) => ({ scale, inside: true, cut: [], lastInReach: true })),
      );
      await expectNothingShown(run);
    },
    TEST_MS,
  );

  const STATES = [
    {
      name: 'waystone-unmeasured',
      danger: () => okOf(FULL.slice(8, 10), { ...NOTHING, unmeasured: 2 }, 3),
      text: 'No danger here has a number yet.',
    },
    {
      name: 'waystone-no-build',
      danger: (): WaystoneDanger => ({ status: 'no-build' }),
      text: 'Load your PoE2 character',
    },
    {
      name: 'waystone-old-build',
      danger: () => okOf(FULL.slice(1, 5), { ...NOTHING, hitsLostPct: 48.2 }, 75),
      text: 'old build, imported 3 d ago',
    },
    {
      name: 'waystone-login-ended',
      danger: () => {
        const { build, ...danger } = okOf(FULL.slice(1, 5), { ...NOTHING, hitsLostPct: 48.2 }, 23);
        return { ...danger, build: { ...build, refresh: 'login-ended' as const } };
      },
      text: 'old build, imported 23 h ago, PoB2 login ended',
    },
    {
      name: 'waystone-another',
      danger: () => {
        const { build, ...danger } = okOf(FULL.slice(1, 5), { ...NOTHING, hitsLostPct: 48.2 }, 23);
        return { ...danger, build: { ...build, refresh: 'another' as const } };
      },
      text: 'the character you play is being measured',
    },
    {
      name: 'waystone-failed',
      danger: (): WaystoneDanger => ({
        status: 'failed',
        reason: 'Path of Building is busy or gave no answer. Copy the waystone again.',
      }),
      text: 'Path of Building is busy',
    },
  ] as const;

  // The words of each state are waystone-view.test.ts's: the window shows that each stands whole.
  it(
    'draws each state whole, one after another',
    async (test) => {
      const { expect } = test;
      const answer: { danger: () => WaystoneDanger } = { danger: STATES[0].danger };
      const run = await startWith(test, () => answer.danger());
      const seen: unknown[] = [];
      for (const { name, danger, text } of STATES) {
        answer.danger = danger;
        await pressOn(run.cdp, 'waystone-rare.txt');
        const shown = await seenOnce(run.cdp, text);
        expectDrawn(await run.capture(name));
        seen.push({ name, inside: shown?.inside, cut: shown?.cut });
      }

      expect(seen).toEqual(STATES.map(({ name }) => ({ name, inside: true, cut: [] })));
    },
    TEST_MS,
  );
});
