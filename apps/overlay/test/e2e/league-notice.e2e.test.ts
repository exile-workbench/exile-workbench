// @layer e2e. S16 R41, R42, AC45 (amendment of 09.12.2026): the built overlay, every window hidden on the fake daemon,
// draws the league notice above the price block in the price window and the quick widget: a new league while the
// configured one is still listed, the configured league gone, and after Switch, which posts one /leagues/switch through
// main and ends switched once /status names the new league. Drawn to league-<case>.png.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { parseJsonText } from '@exile-workbench/contracts';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { startFakeDaemon, type FakeHandler, type FakeRequest } from '../fake-daemon.ts';
import { copyItemEvent, deliver } from './cdp-client.ts';
import { e2ePaths } from './overlay-app.ts';
import { expectDrawn, okResponse, overlayBuilt, overlayFor } from './scenario-support.ts';

const TEST_MS = loadScaledMs(240_000);
// The notice reads /status when the panel mounts: a few seconds at most once the panel is drawn.
const NOTICE_MS = 15_000;
const PATHS = e2ePaths();
const RING = readFileSync(
  join(PATHS.repo, 'packages', 'game-data', 'test', 'fixtures', 'poe2', 'tfx', 'ring-rare.txt'),
  'utf8',
);
const OLD = 'Forbidden Rites';
const NEW = 'Conquerors of Wraeclast';
const UNLISTED_TEXT = `the trade site no longer lists the PoE2 league ${OLD}: switch the league in the notice or in Configure`;

type Watch = {
  readonly configured: string;
  readonly listed: boolean;
  readonly offered: string | null;
};

/** The daemon's /status body for one PoE2 watch, in the full shape the panel's StatusSchema parses. */
const statusBody = (w: Watch): string =>
  JSON.stringify({
    ok: true,
    version: '0.1.0',
    revision: 'e2e',
    protocol: 1,
    uptimeMs: 1,
    ready: true,
    config: { port: 17860, poe2League: w.configured, accountName: '' },
    session: true,
    store: null,
    modules: [],
    workers: [],
    ninja: null,
    liquidity: null,
    budget: null,
    paused: null,
    game: { running: null, reportedAtMs: null },
    contracts: { violations: {} },
    leagues: {
      poe1: {
        configured: '',
        list: 'known',
        listed: null,
        offered: null,
        dismissed: false,
        readAtMs: 1,
        unknownSinceMs: null,
        error: null,
      },
      poe2: {
        ...w,
        list: 'known',
        dismissed: false,
        readAtMs: 1,
        unknownSinceMs: null,
        error: null,
      },
    },
  });

/** A fake daemon whose PoE2 watch the test sets; /leagues/switch moves it to the posted league, as the daemon does. */
const leagueDaemon = async () => {
  const state: { watch: Watch } = { watch: { configured: OLD, listed: true, offered: NEW } };
  const switches: FakeRequest[] = [];
  const routes: readonly (readonly [string, FakeHandler])[] = [
    ['GET /status', () => ({ status: 200, body: statusBody(state.watch) })],
    ['GET /trade2/data/items', () => ({ status: 200, body: '{"result":[]}' })],
    ['GET /trade2/data/stats', () => ({ status: 200, body: '{"result":[]}' })],
    [
      'GET /trade2/data/leagues',
      () => ({
        status: 200,
        body: JSON.stringify({ result: [OLD, NEW, 'Standard'].map((id) => ({ id, text: id })) }),
      }),
    ],
    ['POST /game/presence', () => ({ status: 200, body: '{"ok":true}' })],
    // D37: with the configured league gone the daemon refuses before any search; listed, the S4 ok answer.
    [
      'POST /price',
      () =>
        state.watch.listed
          ? { status: 200, body: JSON.stringify(okResponse()) }
          : {
              status: 503,
              body: JSON.stringify({ ok: false, error: UNLISTED_TEXT, reason: 'no-league' }),
            },
    ],
    [
      'POST /leagues/switch',
      (request) => {
        switches.push(request);
        state.watch = { configured: NEW, listed: true, offered: null };
        return { status: 200, body: JSON.stringify({ ok: true, game: 'poe2', league: NEW }) };
      },
    ],
  ];
  const handlers: Record<string, FakeHandler> = Object.fromEntries(routes);
  const daemon = await startFakeDaemon(handlers);
  return { daemon, state, switches };
};

const NoticeText = z.string().nullable();
/** The league notice's text inside `root`, null when none is drawn. */
const noticeIn = (root: string): string =>
  `(() => { const r = document.querySelector(${JSON.stringify(root)}); const n = r === null ? null : [...r.querySelectorAll('[role=status],[role=alert]')].find((e) => /league|switch/i.test(e.textContent)); return n === undefined || n === null || !n.checkVisibility() ? null : n.textContent.replace(/\\s+/g, ' ').trim(); })()`;
/** The notice's computed text colour inside `root`: the panel sheet (scoped to .ew-ui) gives each tone its own. */
const noticeColourIn = (root: string): string =>
  `getComputedStyle([...document.querySelectorAll(${JSON.stringify(root + ' [role=status], ' + root + ' [role=alert]')})].find((e) => /league|switch/i.test(e.textContent))).color`;
const clickSwitchIn = (root: string): string =>
  `(() => { const b = [...document.querySelectorAll(${JSON.stringify(root + ' button')})].find((e) => e.textContent.trim().startsWith('Switch')); b?.click(); return b !== undefined; })()`;

// Kept at this level for the notice drawn in both windows, and Switch crossing the preload to the daemon.
describe('league notice, every window hidden', () => {
  overlayBuilt();

  it(
    'the price window and the quick widget show the new league, the configured league gone, and switched after one Switch',
    async (test) => {
      const fake = await leagueDaemon();
      const run = await overlayFor(test, fake.daemon);
      const cdp = run.cdp;
      const screenX = z.number().parse(await cdp.evaluate('window.screenX'));

      const press = async (target: 'price-check' | 'price-suggest-quick'): Promise<void> => {
        await cdp.evaluate(
          deliver(
            copyItemEvent(
              RING,
              target === 'price-check' ? {} : { target, x: screenX + 10, y: 300 },
            ),
          ),
        );
      };
      const expectNotice = async (root: string, text: string): Promise<void> => {
        await vi.waitFor(
          async () => {
            const shown = NoticeText.parse(await cdp.evaluate(noticeIn(root)));
            const drawn = z
              .string()
              .parse(
                await cdp.evaluate(
                  `(document.querySelector(${JSON.stringify(root)})?.textContent ?? 'no ${root}').slice(0, 300)`,
                ),
              );
            expect(shown ?? '', `${root} shows: ${drawn}`).toContain(text);
          },
          { timeout: NOTICE_MS, interval: 25 },
        );
      };

      // A new league while the configured one is still listed.
      await press('price-check');
      await expectNotice('#price-window', `New PoE2 league: ${NEW}`);
      const infoColour = z.string().parse(await cdp.evaluate(noticeColourIn('#price-window')));
      expectDrawn(await run.capture('league-new-panel'));
      await press('price-suggest-quick');
      await expectNotice('.ew-quick', `New PoE2 league: ${NEW}`);
      expectDrawn(await run.capture('league-new-quick'));

      // The configured league gone: the loud notice, and the price refused before any search.
      fake.state.watch = { configured: OLD, listed: false, offered: NEW };
      await press('price-check');
      await expectNotice('#price-window', `Your PoE2 league ${OLD} is no longer listed`);
      // The loud tone is drawn in its own colour, not the host's inherited text colour.
      const probe = z
        .string()
        .parse(
          await cdp.evaluate(
            `(() => { const n = document.querySelector('#price-window [role=alert]'); const s = document.querySelector('style[data-ew-panel]')?.textContent ?? ''; return (n?.className ?? 'no alert') + ' | sheet has text-ew-neg: ' + String(s.includes('text-ew-neg')) + ' | sheet head: ' + s.slice(0, 160); })()`,
          ),
        );
      expect(z.string().parse(await cdp.evaluate(noticeColourIn('#price-window'))), probe).not.toBe(
        infoColour,
      );
      expectDrawn(await run.capture('league-gone-panel'));
      await press('price-suggest-quick');
      await expectNotice('.ew-quick', `Your PoE2 league ${OLD} is no longer listed`);
      expectDrawn(await run.capture('league-gone-quick'));

      // Switch in the price window: one POST /leagues/switch through main, switched once /status names it.
      await press('price-check');
      await expectNotice('#price-window', 'no longer listed');
      expect(await cdp.evaluate(clickSwitchIn('#price-window'))).toBe(true);
      await expectNotice('#price-window', `PoE2 switched to ${NEW}`);
      expect(fake.switches.map((r) => parseJsonText(r.body))).toEqual([
        { ok: true, value: { game: 'poe2', league: NEW } },
      ]);
      expectDrawn(await run.capture('league-switched-panel'));
      await press('price-suggest-quick');
      await vi.waitFor(
        async () => {
          expect(NoticeText.parse(await cdp.evaluate(noticeIn('.ew-quick')))).toBeNull();
        },
        { timeout: NOTICE_MS, interval: 25 },
      );
      expectDrawn(await run.capture('league-switched-quick'));
    },
    TEST_MS,
  );
});
