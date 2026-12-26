// @layer e2e. S16 R26-R28, R32, R34, R35 (amended 09.12.2026): the built overlay, every window hidden on the fake daemon, draws a failed daemon and a dropped price check as the fault view, a starting and a restarting daemon as the calm starting view from main's typed state, the panel's own re-ask once /status answers, and the next check's ok answer, each captured to daemon-<state>.png.
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { DaemonDown } from '@exile-workbench/contracts';
import { exitCodeText } from '../../src/main/launcher/exit-code.ts';
import { viewText } from '../../src/main/launcher/supervisor-state.ts';
import { startFakeDaemon, type FakeHandler, type FakeReply } from '../fake-daemon.ts';
import { copyItemEvent, deliver, Panel, PANEL_VIEW } from './cdp-client.ts';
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
const RING = readFileSync(
  join(PATHS.repo, 'packages', 'game-data', 'test', 'fixtures', 'poe2', 'tfx', 'ring-rare.txt'),
  'utf8',
);
const AMULET = readFileSync(
  join(PATHS.repo, 'packages', 'game-data', 'test', 'fixtures', 'poe2', 'tfx', 'amulet-rare.txt'),
  'utf8',
);
const WARM_UP = readFileSync(
  join(PATHS.repo, 'packages', 'game-data', 'test', 'fixtures', 'poe2', 'tfx', 'belt-unique.txt'),
  'utf8',
);
const BELT = readFileSync(
  join(PATHS.repo, 'packages', 'game-data', 'test', 'fixtures', 'poe2', 'tfx', 'belt-rare.txt'),
  'utf8',
);
const CAUSE = `exit code ${exitCodeText(3_221_225_477)}, last log line: fatal: database disk image is malformed`;

// main's typed 502 for a daemon that is not running (ew-routes.ts), its state as daemon-door.ts gives it.
const down = (reason: string, daemon: DaemonDown, detail: string | null = null): FakeReply => ({
  status: 502,
  body: JSON.stringify({ ok: false, error: reason, detail, daemon }),
});
const STARTING = down(viewText({ kind: 'starting', sinceMs: 0, restarting: null }, 23_000), {
  state: 'starting',
  elapsedSec: 23,
  attempt: null,
  of: null,
});
const RESTARTING = down(
  viewText({ kind: 'starting', sinceMs: 0, restarting: { attempt: 2, of: 3, cause: CAUSE } }, 4000),
  { state: 'restarting', elapsedSec: 4, attempt: 2, of: 3 },
);
const OK = { status: 200, body: JSON.stringify(okResponse()) } as const satisfies FakeReply;
const READY = { status: 200, body: '{"protocol":1,"ready":true}' } as const satisfies FakeReply;

/**
 * Each state: the price answer, the status answer the panel's wait reads, the item copied (none = the panel's own
 * re-ask), and what the panel must draw.
 */
const STATES = [
  {
    name: 'failed',
    reply: down(
      'The daemon stopped 4 times in a row and was not restarted. Press the price key again to start it.',
      { state: 'failed', elapsedSec: 0, attempt: null, of: null },
      `last: ${CAUSE}`,
    ),
    status: READY,
    item: RING,
    view: 'fault',
    mark: 'Press the price key again to start it.',
  },
  {
    name: 'dropped',
    // R32: the hop the dying daemon dropped, as withPriceCause words it and ew-routes answers it.
    reply: {
      status: 502,
      body: JSON.stringify({
        ok: false,
        error: `The daemon did not answer this price check. Ask again. ${viewText(
          { kind: 'starting', sinceMs: 0, restarting: { attempt: 1, of: 3, cause: 'exit code 1' } },
          0,
        )}`,
      }),
    },
    status: READY,
    item: RING,
    view: 'fault',
    mark: 'The daemon did not answer this price check. Ask again.',
  },
  {
    name: 'starting',
    reply: STARTING,
    status: STARTING,
    item: RING,
    view: 'starting',
    mark: 'The price service is starting, 23 s so far',
  },
  {
    name: 'restarting',
    reply: RESTARTING,
    status: RESTARTING,
    item: RING,
    view: 'starting',
    mark: 'The price service is restarting, try 2 of 3',
  },
  // R35: the daemon answers /status, so the panel's wait asks the same item again by itself.
  { name: 'reask', reply: OK, status: READY, item: null, view: 'ok', mark: '' },
  // R35, W4: a re-ask answered starting again ends the wait with the final state.
  {
    name: 'still-starting',
    reply: STARTING,
    status: READY,
    item: AMULET,
    view: 'fault',
    mark: 'The price service is still not ready: press the price key again in a moment.',
  },
  { name: 'recovered', reply: OK, status: READY, item: BELT, view: 'ok', mark: '' },
] as const;
// The price block's card as the overlay draws it: the panel sheet is @scope (.ew-ui), so a card on the scope root itself
// falls back to the reset's near-white border and no padding.
const CARD_STYLE =
  "(() => { const c = document.querySelector('.ew-card'); if (c === null) return null; const s = getComputedStyle(c); return { border: s.borderTopColor, padding: s.paddingTop }; })()";
const CardStyle = z.object({ border: z.string(), padding: z.string() }).nullable();

const FIXED_ROUTES = [
  ['GET /trade2/data/items', '{"result":[]}'],
  ['GET /trade2/data/stats', '{"result":[]}'],
  ['GET /trade2/data/leagues', '{"result":[{"id":"Standard","text":"Standard"}]}'],
  ['POST /game/presence', '{"ok":true}'],
] as const;

// Kept at this level for main's typed state crossing the preload into the built panel, and the panel's own ask after it.
describe('daemon states in the panel, every window hidden', () => {
  overlayBuilt();

  it(
    'failed and a dropped check draw the fault view, starting and restarting the calm starting view from the typed state, the panel re-asks by itself once the daemon answers, and the next check draws ok, each to daemon-<state>.png',
    async (test) => {
      const prices: unknown[] = [];
      const answer: { next: FakeReply; status: FakeReply } = {
        next: STATES[0].reply,
        status: READY,
      };
      const handlers: Record<string, FakeHandler> = Object.fromEntries(
        FIXED_ROUTES.map(([route, body]) => [route, () => ({ status: 200, body })]),
      );
      handlers['GET /status'] = () => answer.status;
      handlers['POST /price'] = (request) => {
        prices.push(request);
        return answer.next;
      };
      const daemon = await startFakeDaemon(handlers);
      const run = await overlayFor(test, daemon);
      const shots: string[] = [];
      // A first check (not captured) lets the panel load its fonts: the first paint otherwise lacks icons and digits.
      answer.next = OK;
      await run.cdp.evaluate(deliver(copyItemEvent(WARM_UP)));
      await vi.waitFor(
        async () => {
          expect(prices).toHaveLength(1);
          expect(Panel.parse(await run.cdp.evaluate(PANEL_VIEW))?.classes).toContain('ew-view-ok');
        },
        { timeout: START_MS, interval: 25 },
      );
      for (const state of STATES) {
        const asked = prices.length;
        answer.next = state.reply;
        answer.status = state.status;
        if (state.item !== null) {
          await run.cdp.evaluate(deliver(copyItemEvent(state.item)));
        }
        await vi.waitFor(
          async () => {
            // The still-starting state is the user's ask and the panel's one re-ask.
            expect(prices).toHaveLength(asked + (state.name === 'still-starting' ? 2 : 1));
            const view = Panel.parse(await run.cdp.evaluate(PANEL_VIEW));
            expect(view?.classes, `${state.name}: ${view?.text ?? 'no panel'}`).toContain(
              `ew-view-${state.view}`,
            );
            expect(view?.drawn).toBe(true);
            expect(view?.text).toContain(state.mark);
          },
          { timeout: START_MS, interval: 25 },
        );
        const card = CardStyle.parse(await run.cdp.evaluate(CARD_STYLE));
        expect(card, `${state.name}: the card`).not.toBeNull();
        // The dark theme's --border; on the scope root the card showed the reset's rgb(237, 242, 247) and no padding.
        expect(card?.border, `${state.name}: border colour`).toBe('rgb(54, 58, 63)');
        expect(card?.padding, `${state.name}: padding`).toBe('12px');
        // The icon font draws only once loaded: a shot before it shows empty boxes.
        expect(
          await run.cdp.evaluate('document.fonts.ready.then(() => document.fonts.status)'),
        ).toBe('loaded');
        // capture() waits for a frame painted after it was asked.
        expectDrawn(await run.capture(`daemon-${state.name}`));
        shots.push(join(PATHS.out, `daemon-${state.name}.png`));
      }
      process.stderr.write(`e2e evidence daemon-states: ${shots.join(' ')}\n`);
      await expectNothingShown(run);
    },
    TEST_MS,
  );
});
