// @layer e2e. S24 R25, AC19: the built overlay under --game=poe1, every window hidden on the fake daemon: APT's price
// window holds the price panel between its filters and its listings for a rare, a unique and a currency stack, each ask
// reaches the daemon as POST /price with game poe1, the quick key's event opens the quick widget with the same answer,
// each view is captured to .build/e2e/poe1-<case>.png, and the host stays untouched.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { startFakeDaemon, type FakeDaemon, type FakeRequest } from '../fake-daemon.ts';
import { copyItemEvent, deliver, Panel, PANEL_VIEW, parsed } from './cdp-client.ts';
import { e2ePaths, START_MS } from './overlay-app.ts';
import {
  expectDrawn,
  expectNothingShown,
  okResponse,
  overlayBuilt,
  overlayFor,
} from './scenario-support.ts';

const TEST_MS = loadScaledMs(240_000);
const PATHS = e2ePaths();
const ITEMS = join(PATHS.repo, 'packages', 'game-data', 'test', 'fixtures', 'poe1', 'items');
const CASES = [
  { name: 'rare', file: '11-rare.txt' },
  { name: 'unique', file: '12-identified-unique.txt' },
  { name: 'currency', file: '01-chaos-orb-stack.txt' },
] as const;
const QUICK_TYPE = 'price-suggest-quick';
const PRICE_ROUTE = 'POST /price';

// GGG's /api/leagues answer as the daemon's /trade/data/leagues passes it (trade-proxy README): one challenge league.
const LEAGUES = JSON.stringify([
  { id: 'Standard', realm: 'pc', rules: [] },
  { id: 'Hardcore', realm: 'pc', rules: [{ id: 'Hardcore' }] },
  { id: 'Mercenaries', realm: 'pc', rules: [] },
]);
const FIXED = {
  'GET /status': '{"protocol":1,"ready":true}',
  'POST /game/presence': '{"ok":true}',
  'GET /trade/data/leagues': LEAGUES,
  'POST /trade/search/*': '{"id":"q1","result":[],"total":0}',
  'POST /trade/exchange/*': '{"id":"q2","result":{},"total":0}',
  'GET /trade/fetch/*': '{"result":[]}',
  'GET /ninja/poe1/dense': '{"lines":[]}',
} as const;

/** A fake daemon answering APT's PoE1 reads, and /price with the S4 fixture's ok answer, each ask kept. */
const poe1Daemon = async (): Promise<{
  readonly daemon: FakeDaemon;
  readonly prices: FakeRequest[];
}> => {
  const prices: FakeRequest[] = [];
  const daemon = await startFakeDaemon({
    ...Object.fromEntries(
      Object.entries(FIXED).map(([route, body]) => [route, () => ({ status: 200, body })]),
    ),
    [PRICE_ROUTE]: (request) => {
      prices.push(request);
      return { status: 200, body: JSON.stringify(okResponse()) };
    },
  });
  return { daemon, prices };
};

const PriceBody = z.object({ game: z.string(), itemText: z.string() });

/**
 * The panel's place in CheckedItem's column: the child before it is FiltersBlock (its first row is the filter buttons,
 * `pb-3`), the one after it the listing (`layout-column`) or the Search row.
 */
const PANEL_PLACE =
  "(() => { const p = document.querySelector('.ew-price-panel'); const root = p?.closest('.p-4.layout-column'); if (!p || !root) return null; let child = p; while (child.parentElement !== root) child = child.parentElement; const prev = child.previousElementSibling; const next = child.nextElementSibling; return { filtersBefore: prev !== null && prev.firstElementChild !== null && prev.firstElementChild.classList.contains('pb-3'), listingAfter: next !== null && (next.classList.contains('layout-column') || next.querySelector('button.btn') !== null) }; })()";
const Place = z.object({ filtersBefore: z.boolean(), listingAfter: z.boolean() }).nullable();

// Kept at this level for the panel mounted by the patch inside APT's own price window.
describe('PoE1 panel, every window hidden', () => {
  overlayBuilt();

  it(
    "under --game=poe1 APT's price window holds the panel between the filters and the listings for a rare, a unique and a currency stack, the fake daemon sees three POST /price bodies with game poe1, a quick-key event opens the quick widget with the same answer, each capture is written, and the host stays untouched",
    async (test) => {
      const fake = await poe1Daemon();
      const run = await overlayFor(test, fake.daemon, { game: 'poe1' });
      const cdp = run.cdp;
      const shots: string[] = [];

      for (const c of CASES) {
        const text = readFileSync(join(ITEMS, c.file), 'utf8');
        const asked = fake.prices.length;
        await cdp.evaluate(deliver(copyItemEvent(text)));
        await vi.waitFor(
          async () => {
            expect(fake.prices).toHaveLength(asked + 1);
            const view = Panel.parse(await cdp.evaluate(PANEL_VIEW));
            expect(view?.classes, `${c.name}: ${view?.text ?? 'no panel'}`).toContain('ew-view-ok');
            expect(view?.drawn).toBe(true);
            const place = Place.parse(await cdp.evaluate(PANEL_PLACE));
            expect(place?.filtersBefore).toBe(true);
            expect(place?.listingAfter).toBe(true);
          },
          { timeout: START_MS, interval: 25 },
        );
        const body = parsed(fake.prices[asked]?.body ?? '{}', PriceBody, 'price body');
        expect(body.game).toBe('poe1');
        expect(body.itemText).toBe(text);
        expectDrawn(await run.capture(`poe1-${c.name}`));
        shots.push(join(PATHS.out, `poe1-${c.name}.png`));
      }

      // The quick key's event: the quick widget asks again and shows the same answer.
      const rare = readFileSync(join(ITEMS, CASES[0].file), 'utf8');
      const screenX = z.number().parse(await cdp.evaluate('window.screenX'));
      const asked = fake.prices.length;
      await cdp.evaluate(
        deliver(copyItemEvent(rare, { target: QUICK_TYPE, x: screenX + 10, y: 300 })),
      );
      await vi.waitFor(
        async () => {
          expect(fake.prices).toHaveLength(asked + 1);
          expect(
            await cdp.evaluate(
              "(() => { const q = document.querySelector('.ew-quick'); return q !== null && q.checkVisibility() && q.querySelector('.ew-headline') !== null; })()",
            ),
          ).toBe(true);
        },
        { timeout: START_MS, interval: 25 },
      );
      expect(parsed(fake.prices[asked]?.body ?? '{}', PriceBody, 'price body').game).toBe('poe1');
      expectDrawn(await run.capture('poe1-quick'));
      shots.push(join(PATHS.out, 'poe1-quick.png'));

      process.stderr.write(`e2e evidence poe1-panel: ${shots.join(' ')}\n`);
      await expectNothingShown(run);
    },
    TEST_MS,
  );
});
