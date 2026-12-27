// @layer e2e. Over a drawn reward list in each game's built overlay, every window hidden, a press's
// labels stand beside the rows' text and inside the window at 100, 125 and 150 % scaling and in a narrow window, take no
// mouse, and the page confirms to main once they are off the screen. A press of the key itself asks for one read and
// copies nothing.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  SCREEN_CLEARED_EVENT,
  SCREEN_PRICE_EVENT,
} from '@exile-workbench/price-panel/screen-event';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { ChaosSchema, DivineSchema } from '@exile-workbench/contracts';
import {
  listAnswerOf,
  rowWith,
  VisionAnswerSchema,
  type VisionAnswer,
} from '@exile-workbench/contracts/vision';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { deliver, parsed, type Cdp } from './cdp-client.ts';
import { e2ePaths, START_MS } from './overlay-app.ts';
import { expectDrawn, expectNothingShown, overlayPerTest } from './scenario-support.ts';
import { GAME_FOCUS_MARK, PAGE_SIZE_MARK, PRESS_MARK, type Audit } from './wrapper-main.ts';

const TEST_MS = loadScaledMs(240_000);
const READ_ROUTE = 'POST /vision/read';
const COPY_LINE = 'If the game copies this item, press CapsLock or Ctrl + D on it.';
/** The C of a copy as the guard records it: uiohook's code 46. */
const COPY_TAP = 'tap 46 []';

/** The daemon module's own answers of the drawn lists, held equal by its test, so the labels are drawn as they are in game. */
const recorded = () =>
  parsed(
    readFileSync(
      join(e2ePaths().repo, 'packages', 'contracts', 'fixtures', 'vision-priced.json'),
      'utf8',
    ),
    z.strictObject({
      filled: VisionAnswerSchema,
      gaps: VisionAnswerSchema,
      gems: VisionAnswerSchema,
      panel: VisionAnswerSchema,
    }),
    'vision-priced.json',
  );

/** The trade site's prices of the nine gems in exalted, one of them refused. */
const GEM_PRICES = [null, 1, 3, 13.05, 'refused', 1, 13, 1, 7.4, 1] as const;

/** The gem list once every ask was answered. */
const answeredGems = (answer: VisionAnswer): VisionAnswer => {
  if (answer.kind !== 'list') {
    return answer;
  }
  const rows = answer.rows.map((row, i) => {
    const exalted = GEM_PRICES[i] ?? null;
    if (row.item === null || exalted === null) {
      return row;
    }
    const { ask, ...item } = row.item;
    if (ask === undefined) {
      return row;
    }
    const chaos = ChaosSchema.parse(typeof exalted === 'number' ? exalted / 13 : 0);
    const price = { chaos, divine: DivineSchema.parse(chaos / 24) };
    return exalted === 'refused'
      ? rowWith(row, { ...item, price: null, why: 'the trade site is busy' })
      : rowWith(row, { ...item, price: { ...price, exalted }, why: null });
  });
  return listAnswerOf({ ...answer, rows });
};

/** A list with a row the panel shows and nobody read. */
const withMissing = (answer: VisionAnswer): VisionAnswer =>
  answer.kind === 'list' ? listAnswerOf({ ...answer, isWhole: false, missing: 1 }) : answer;

const LISTS = {
  filled: () => recorded().filled,
  missing: () => withMissing(recorded().filled),
  gaps: () => recorded().gaps,
  gems: () => recorded().gems,
  panel: () => recorded().panel,
  answeredGems: () => answeredGems(recorded().gems),
} as const;

/** One of them with its rows ending at `right`, in client pixels. */
const listView = (right: number, name: keyof typeof LISTS) => {
  const answer = LISTS[name]();
  if (answer.kind !== 'list') {
    throw new Error('the recorded answer is no list');
  }
  const rows = answer.rows.map((row) => ({ ...row, box: { ...row.box, x: right - row.box.w } }));
  return { kind: 'answer', answer: { ...answer, rows } } as const;
};
const show = (view: object, at = { x: 300, y: 400 }): string =>
  deliver(JSON.stringify({ name: SCREEN_PRICE_EVENT, payload: { kind: 'show', at, view } }));

/** The game's list under the labels: each row's text ends where its box does, in client pixels. */
const drawList = (view: object): string => `(() => {
  document.getElementById('ew-drawn-list')?.remove();
  const s = devicePixelRatio;
  const page = document.createElement('div');
  page.id = 'ew-drawn-list';
  page.style.cssText = 'position:fixed;inset:0;background:linear-gradient(120deg,#2b2620,#4a3d2c 60%,#1c1a18);';
  for (const { text, box } of ${JSON.stringify(view)}.answer?.rows ?? []) {
    const row = document.createElement('div');
    row.textContent = text;
    row.style.cssText = 'position:absolute;white-space:nowrap;display:flex;justify-content:flex-end;color:#d8c9a3;font-family:Georgia,serif;line-height:' + box.h / s + 'px;'
      + 'left:' + box.x / s + 'px;top:' + box.y / s + 'px;width:' + box.w / s + 'px;font-size:' + (box.h * 0.85) / s + 'px;';
    page.append(row);
  }
  document.body.prepend(page);
  return true;
})()`;

const Rect = z.object({ left: z.number(), top: z.number(), right: z.number(), bottom: z.number() });
const Layout = z
  .object({
    scale: z.number().positive(),
    width: z.number(),
    height: z.number(),
    plates: z.array(
      Rect.extend({ text: z.string(), main: z.boolean(), noteOverName: z.boolean() }),
    ),
    /** The labels that took the mouse at their own middle. */
    hit: z.number(),
  })
  .nullable();

const LAYOUT = `(() => {
  const plates = [...document.querySelectorAll('.ew-screen-row, .ew-screen-summary, .ew-screen-box')];
  if (plates.length === 0) return null;
  const rect = (e) => { const { left, top, right, bottom } = e.getBoundingClientRect(); return { left, top, right, bottom }; };
  return {
    scale: devicePixelRatio, width: innerWidth, height: innerHeight,
    plates: plates.map((p) => {
      const main = p.querySelector('.ew-screen-main, .ew-screen-text');
      const r = rect(p); const m = main.getBoundingClientRect();
      const name = p.querySelector('.ew-screen-name');
      // A note that stays in the plate while the name beside it is cut.
      const noteOverName = name !== null && name.scrollWidth > name.clientWidth
        && [...p.querySelectorAll('.ew-screen-note')].some((n) => n.getBoundingClientRect().top < r.bottom);
      return { ...r, noteOverName, text: p.innerText.split('\\n').join(' | '), main: m.width > 0 && m.left >= r.left && m.right <= r.right + 0.5 };
    }),
    hit: plates.filter((p) => { const r = p.getBoundingClientRect(); return document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)?.closest('.ew-screen'); }).length,
  };
})()`;

const readLayout = async (cdp: Cdp): Promise<NonNullable<z.infer<typeof Layout>>> =>
  vi.waitFor(
    async () => {
      const layout = Layout.parse(await cdp.evaluate(LAYOUT));
      if (layout === null) {
        throw new Error('no label is drawn yet');
      }
      return layout;
    },
    { timeout: START_MS, interval: 25 },
  );

const PageSize = z.tuple([z.number(), z.number(), z.number()]);
/** A window's size is whole units of the primary display's own scaling, so a fractional one lands a few pixels off. */
const OFF_BY = 4;

/** The hidden window at a game client's size in physical pixels, the page at `scale` of Windows scaling. */
const resize = async (
  cdp: Cdp,
  {
    width,
    height,
    scale,
  }: { readonly width: number; readonly height: number; readonly scale: number },
): Promise<void> => {
  const asked = PAGE_SIZE_MARK + [width, height, scale].join('x');
  await cdp.evaluate(`console.log(${JSON.stringify(asked)})`);
  await vi.waitFor(
    async () => {
      const [w, h, ratio] = PageSize.parse(
        await cdp.evaluate('[innerWidth, innerHeight, devicePixelRatio]'),
      );
      expect(Math.abs(w - width / scale)).toBeLessThanOrEqual(OFF_BY);
      expect(Math.abs(h - height / scale)).toBeLessThanOrEqual(OFF_BY);
      expect(ratio).toBeCloseTo(scale, 2);
    },
    { timeout: START_MS, interval: 25 },
  );
  // The page's own event comes a frame after its new size: labels drawn before it stand at the last size's places.
  await cdp.evaluate("dispatchEvent(new Event('resize'))");
};

type Plate = z.infer<typeof Rect>;
const meets = (a: Plate, b: Plate): boolean =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

const SIZES = [
  { name: 'wide-100', width: 2560, height: 1440, scale: 1, right: 1500, list: 'filled' },
  // The user's panel, its gems asked for, then answered.
  { name: 'gems-asked', width: 2560, height: 1440, scale: 1, right: 715, list: 'gems' },
  { name: 'gems-priced', width: 2560, height: 1440, scale: 1, right: 715, list: 'answeredGems' },
  // Every kind of row the panel holds, one with its count lost.
  { name: 'panel-rows', width: 2560, height: 1440, scale: 1, right: 715, list: 'panel' },
  { name: 'row-missing', width: 2560, height: 1440, scale: 1, right: 715, list: 'missing' },
  { name: 'wide-125', width: 2560, height: 1440, scale: 1.25, right: 1500, list: 'gaps' },
  { name: 'hd-100', width: 1920, height: 1080, scale: 1, right: 1100, list: 'filled' },
  { name: 'hd-150', width: 1920, height: 1080, scale: 1.5, right: 1100, list: 'gaps' },
  { name: 'right-edge', width: 1920, height: 1080, scale: 1, right: 1910, list: 'gaps' },
  { name: 'narrow', width: 800, height: 1000, scale: 1, right: 600, list: 'gaps' },
  // A host whose root font is large: the kit's rem grows with it, the places do not.
  { name: 'large-font', width: 1920, height: 1080, scale: 1, right: 1100, list: 'gaps', font: 22 },
] as const;

// Kept at this level for the labels' laid out boxes at each scale, and the key's way through main.
describe.concurrent('screen price labels, every window hidden', () => {
  const start = overlayPerTest();

  it(
    'at each size and scale a label stands beside each row, over no text of the list, inside the window, and takes no mouse',
    async (test) => {
      const { expect } = test;
      const overlay = await start({ test, game: 'poe2' }, '{}');
      const { cdp } = overlay;
      for (const size of SIZES) {
        const view = listView(size.right, size.list);
        await resize(cdp, size);
        const font = 'font' in size ? size.font : 16;
        await cdp.evaluate(`document.documentElement.style.fontSize = '${String(font)}px'`);
        await cdp.evaluate(drawList(view));
        await cdp.evaluate(show(view));
        const layout = await readLayout(cdp);
        expectDrawn(await overlay.capture(`screen-labels-${size.name}`));
        process.stderr.write(
          `e2e evidence screen-labels ${size.name}: ${JSON.stringify(layout.plates.map(({ text }) => text))}\n`,
        );

        const { rows } = view.answer;
        const texts = rows.map(({ box }) => ({
          left: box.x / layout.scale,
          right: (box.x + box.w) / layout.scale,
          top: box.y / layout.scale,
          bottom: (box.y + box.h) / layout.scale,
        }));
        const { plates } = layout;
        // A list read whole has labels alone: the line over them only says what is left out.
        const isSilent =
          view.answer.missing === undefined &&
          rows.every(({ item }) => (item?.price ?? null) !== null);
        expect(plates).toHaveLength(rows.length + (isSilent ? 0 : 1));
        expect(plates.filter((p) => texts.some((text) => meets(p, text)))).toEqual([]);
        expect(
          plates.filter((p) => plates.some((other) => other !== p && meets(p, other))),
        ).toEqual([]);
        expect(
          plates.filter(
            ({ left, top, right, bottom }) =>
              left < 0 || top < 0 || right > layout.width || bottom > layout.height,
          ),
        ).toEqual([]);
        // A row says its name whole, and a note a player weighs the price by; never the price window's sentences.
        expect(plates.filter(({ text }) => text.includes('poe.ninja'))).toEqual([]);
        expect(plates.filter(({ text }) => text.includes('thin market'))).toHaveLength(
          rows.filter(({ item }) => item !== null && item.warnings.includes('thin market')).length,
        );
        expect(plates.filter(({ noteOverName }) => noteOverName)).toEqual([]);
        // The price itself is never cut, whatever room the name has.
        expect(plates.filter(({ main }) => !main)).toEqual([]);
        expect(layout.hit).toBe(0);
      }
      await expectNothingShown(overlay);
    },
    TEST_MS,
  );

  it.for(['poe1', 'poe2'] as const)(
    'in the %s overlay the screen key held with its Alt asks for one read, sends no key and reads no clipboard; the price key copies and ends the labels (AC7); why a press read nothing stands by the cursor, and main is told when it is gone',
    { timeout: TEST_MS },
    async (game, test) => {
      const { expect } = test;
      const text = 'not sure: no reward list on the screen';
      const reads: string[] = [];
      const overlay = await start({ test, game }, '{}', {
        [READ_ROUTE]: ({ body }) => {
          reads.push(body);
          const answer = { kind: 'not-sure', game, reason: 'no-list', text, read: null };
          return { status: 200, body: JSON.stringify(answer) };
        },
      });
      const { cdp, audit } = overlay;
      const settings = join(overlay.home, 'Local', 'ExileWorkbench', 'settings.json');
      const stored = parsed(readFileSync(settings, 'utf8'), z.looseObject({}), 'settings.json');
      writeFileSync(settings, JSON.stringify({ ...stored, vision: { enabled: true } }));
      const mark = async (line: string): Promise<unknown> =>
        cdp.evaluate(`console.log(${JSON.stringify(line)})`);
      const auditOnce = async (check: (now: Audit) => void): Promise<void> =>
        vi.waitFor(
          async () => {
            check(await audit());
          },
          { timeout: START_MS, interval: 25 },
        );
      // Main has its hotkeys once it tracks a window; the game's focus registers them once.
      await auditOnce(({ attachTitles }) => {
        expect(attachTitles.length).toBeGreaterThan(0);
      });
      await mark(GAME_FOCUS_MARK);
      await auditOnce(({ shortcutsRefused, keysRefused }) => {
        expect(shortcutsRefused).toEqual(expect.arrayContaining(['Alt+G', 'Ctrl+D']));
        // The mark's own turn of the wheel, its key come and gone before the press.
        expect(keysRefused).toHaveLength(1);
      });
      const before = await audit();

      await mark(`${PRESS_MARK}Alt+G`);
      const { plates } = await readLayout(cdp);
      const pressed = await audit();
      process.stderr.write(
        `e2e evidence screen-press ${game}: reads ${JSON.stringify(reads)}, plates ${JSON.stringify(plates)}, keys ${JSON.stringify(pressed.keysRefused)}, clipboard reads ${String(pressed.clipboardReads)}\n`,
      );
      expect(plates.map((p) => p.text)).toEqual([`${text} | ${COPY_LINE}`]);
      expect(reads).toHaveLength(1);
      expect(pressed.keysRefused).toEqual(before.keysRefused);
      expect(pressed.clipboardReads).toBe(0);
      expect(pressed.clipboardWrites).toEqual([]);

      await mark(`${PRESS_MARK}Ctrl+D`);
      await auditOnce(({ keysRefused }) => {
        expect(keysRefused).toContain(COPY_TAP);
      });
      await vi.waitFor(async () => {
        expect(await cdp.evaluate(LAYOUT)).toBeNull();
      });
      expect(reads).toHaveLength(1);

      const unknown = 'not sure: the name is not in the item data';
      const answer = {
        kind: 'not-sure',
        game,
        reason: 'not-known',
        text: unknown,
        read: 'ORB OF NOWHERE',
      };
      await cdp.evaluate(drawList({}));
      await cdp.evaluate(show({ kind: 'answer', answer }));
      const box = await readLayout(cdp);
      expectDrawn(await overlay.capture(`screen-labels-not-sure-${game}`));

      expect(box.plates.map((p) => p.text)).toEqual([
        `${unknown} | “ORB OF NOWHERE” | ${COPY_LINE}`,
      ]);
      expect(box.hit).toBe(0);

      const visibility = (payload: { readonly isVisible: boolean }): string =>
        deliver(JSON.stringify({ name: 'MAIN->OVERLAY::visibility', payload }));
      await cdp.evaluate(visibility({ isVisible: false }));
      await vi.waitFor(async () => {
        expect(await cdp.evaluate(LAYOUT)).toBeNull();
      });
      await cdp.evaluate(visibility({ isVisible: true }));
      expect((await readLayout(cdp)).plates).toHaveLength(1);

      const clear = { name: SCREEN_PRICE_EVENT, payload: { kind: 'clear', seq: 1 } };
      await cdp.evaluate(deliver(JSON.stringify(clear)));
      // A hidden page paints only when a capture asks it to, and the page confirms from its frames.
      await overlay.capture(`screen-labels-cleared-${game}`);
      await vi.waitFor(
        async () => {
          expect(await cdp.evaluate('window.__ewSent')).toContain(SCREEN_CLEARED_EVENT);
        },
        { timeout: START_MS, interval: 25 },
      );
      expect(await cdp.evaluate(LAYOUT)).toBeNull();
      await expectNothingShown(overlay, { refused: ['BrowserWindow.showInactive refused'] });
    },
  );
});
