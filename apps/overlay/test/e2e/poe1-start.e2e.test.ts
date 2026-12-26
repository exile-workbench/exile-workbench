// @layer e2e. S24 R25 (AC19's start half), R2, R3, R21: the built overlay started hidden with --game=poe1 serves APT's
// own renderer build (main/dist/poe1), keeps its data in the ExileWorkbench-overlay-poe1 folder, logs the choice and
// posts presence with game poe1, sees no window of the desktop (R19, R22), and the host stays untouched.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { startFakeDaemon, type FakeHandler, type FakeRequest } from '../fake-daemon.ts';
import { AUTO_SWITCH_MS } from '../../src/main/game-choice/auto-switch.ts';
import { parsed } from './cdp-client.ts';
import { builtScript, START_MS } from './overlay-app.ts';
import { expectNothingShown, overlayBuilt, overlayFor } from './scenario-support.ts';
import { GAME_ATTACH_MARK, hurried } from './wrapper-main.ts';

const TEST_MS = loadScaledMs(180_000);
const Presence = z.object({ game: z.string() });
const gameOf = (request: FakeRequest): string => parsed(request.body, Presence, 'presence').game;

/** The fake daemon's three routes a PoE1 start reads, presence kept. */
const startRoutes = (presence: FakeRequest[]): Record<string, FakeHandler> => {
  const routes: Record<string, FakeHandler> = {};
  routes['GET /status'] = () => ({ status: 200, body: '{"protocol":1,"ready":true}' });
  routes['GET /trade/data/leagues'] = () => ({ status: 200, body: '[]' });
  routes['POST /game/presence'] = (request) => {
    presence.push(request);
    return { status: 200, body: '{"ok":true}' };
  };
  return routes;
};

// Kept at this level for the program started for PoE1: its renderer build, its folder, its log.
describe('PoE1 start, every window hidden', () => {
  overlayBuilt();

  it(
    '--game=poe1 serves main/dist/poe1 under the ExileWorkbench-overlay-poe1 folder, posts presence with game poe1 and follows no game the user runs',
    async (test) => {
      const presence: FakeRequest[] = [];
      const daemon = await startFakeDaemon(startRoutes(presence));
      const run = await overlayFor(test, daemon, {
        game: 'poe1',
        mainScript: hurried('setInterval', AUTO_SWITCH_MS),
      });

      const poe1 = builtScript('poe1');
      expect(poe1).not.toBe(builtScript('poe2'));
      const loaded = z
        .array(z.string())
        .parse(
          await run.cdp.evaluate(
            "[...document.querySelectorAll('script[src]')].map((s) => s.getAttribute('src'))",
          ),
        );
      expect(loaded.some((src) => src.endsWith(poe1))).toBe(true);

      expect(existsSync(join(run.roaming, 'ExileWorkbench-overlay-poe1'))).toBe(true);
      await vi.waitFor(
        () => {
          // The guard hides the desktop's windows: with the user's game running this still reads neither.
          expect(run.mainLog()).toContain('game-choice: flag=poe1 running=neither');
        },
        { timeout: START_MS, interval: 25 },
      );
      // Presence's one source is the game window's attach (S24 R18): the wrapper reports one, no window is found.
      // Presence subscribes once the launcher reports the daemon running, so the attach repeats until a post arrives.
      await vi.waitFor(
        async () => {
          await run.cdp.evaluate(`console.log(${JSON.stringify(GAME_ATTACH_MARK)})`);
          expect(presence.map(gameOf)).toContain('poe1');
        },
        { timeout: START_MS, interval: 100 },
      );
      expect(presence.every((p) => gameOf(p) === 'poe1')).toBe(true);
      // The start's read and two of the auto-switch's went through the guard, and nothing switched or restarted.
      await vi.waitFor(
        async () => {
          expect((await run.audit()).windowReads).toBeGreaterThanOrEqual(3);
        },
        { timeout: START_MS, interval: 25 },
      );
      expect(run.mainLog()).not.toContain('auto-switch:');
      expect(run.exitCode()).toBeNull();

      process.stderr.write(
        `e2e evidence poe1-start: script ${poe1}, presence ${String(presence.length)} posts, folder ${join(run.roaming, 'ExileWorkbench-overlay-poe1')}\n`,
      );
      // The attach makes APT show its overlay, which the guard refuses (as the game-focus scenario's).
      await expectNothingShown(run, { refused: ['BrowserWindow.showInactive refused'] });
    },
    TEST_MS,
  );
});
