// The desktop scenarios: the whole overlay (APT main + EE2 renderer) over the visible fake game, the hotkey pressed
// through the OS. Isolated desktop only (isolation.ts): the entry asserts it before the first process starts.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseJson } from '@exile-workbench/contracts';
import { z } from 'zod';
import { createClock } from '../src/adapters/clock.ts';
import { OLD_OVERLAY_NOTICE } from '../src/main/old-overlay.ts';
import {
  startFakeDaemon,
  type FakeDaemon,
  type FakeHandler,
  type FakeRequest,
} from '../test/fake-daemon.ts';
import { connectCdp, overlayPageSocket, type Cdp } from './cdp.ts';
import { poll, startFakeGame, type FakeGame } from './fake-game-client.ts';
import { GAME_BOUNDS, GAME_TITLE } from './host-scenarios.ts';
import { assertIsolated } from './isolation.ts';
import { pressHotkey } from './keys.ts';
import { startOverlay, WINDOWS_PROBE, type OverlayRun, type SimLine } from './overlay-host.ts';
import { killTree, OLD_OVERLAY_IMAGE, startDummy, type Dummy } from './processes.ts';
import { check, type Check, type SimDeps } from './report.ts';
import type { Scenario } from './scenarios.ts';

export type DesktopPaths = {
  readonly electron: string;
  readonly mainJs: string;
  readonly answers: string;
};

/** What one desktop run works with: the scenario, its inputs and where its evidence goes. */
export type DesktopRun = {
  readonly s: Scenario;
  readonly deps: SimDeps;
  readonly paths: DesktopPaths;
  readonly item: string;
  readonly evidence: string[];
};

type Up = {
  readonly game: FakeGame;
  readonly overlay: OverlayRun;
  readonly cdp: Cdp;
  readonly prices: readonly FakeRequest[];
};

const START_MS = 60_000;
const STEP_MS = 15_000;
const QUIET_MS = 5_000;
const INPUT_MS = 5_000;

const Answers = z.object({
  cases: z.record(
    z.string(),
    z.object({
      response: z.looseObject({ shown: z.looseObject({ price: z.unknown(), unit: z.unknown() }) }),
    }),
  ),
});
const PriceBody = z.looseObject({ game: z.string(), itemText: z.string() });
const Panel = z.object({ classes: z.string(), text: z.string(), drawn: z.boolean() }).nullable();

const PANEL_VIEW =
  "(() => { const p = document.querySelector('.ew-price-panel'); if (p === null) return null; const r = p.getBoundingClientRect(); return { classes: p.className, text: p.textContent, drawn: p.checkVisibility() && r.width > 0 && r.height > 0 }; })()";

// The trade data EE2 loads through main's /proxy, as the e2e's FIXED_ROUTES.
const FIXED_ROUTES = [
  ['GET /status', '{"protocol":1,"ready":true}'],
  ['GET /trade2/data/items', '{"result":[]}'],
  ['GET /trade2/data/stats', '{"result":[]}'],
  ['GET /trade2/data/leagues', '{"result":[{"id":"Standard","text":"Standard"}]}'],
  ['POST /game/presence', '{"ok":true}'],
] as const;
const PRICE_ROUTE = 'POST /price';

/** The fake daemon's /price body and the text auto-copy writes for it (`<shown.price> <shown.unit>`, auto-copy.ts). */
const answerOf = (file: string, name: string): { readonly body: string; readonly copy: string } => {
  const parsed = parseJson(readFileSync(file, 'utf8'), Answers, 'price answers');
  const found = parsed.ok ? parsed.value.cases[name] : undefined;
  if (found === undefined) {
    throw new Error(`no answer case ${name} in ${file}`);
  }
  return {
    body: JSON.stringify(found.response),
    copy: `${String(found.response.shown.price)} ${String(found.response.shown.unit)}`,
  };
};

const lineOf = (run: OverlayRun, sim: string): SimLine | null =>
  run.lines.find((l) => l.sim === sim) ?? null;
const count = (run: OverlayRun, sim: string): number =>
  run.lines.filter((l) => l.sim === sim).length;

const startDaemon = async (answer: string, prices: FakeRequest[]): Promise<FakeDaemon> => {
  const handlers: Record<string, FakeHandler> = Object.fromEntries(
    FIXED_ROUTES.map(([route, body]) => [route, () => ({ status: 200, body })]),
  );
  handlers[PRICE_ROUTE] = (request) => {
    prices.push(request);
    return { status: 200, body: answer };
  };
  return startFakeDaemon(handlers);
};

/** Every process this run started, ended by PID tree; the temp folders removed. */
class Live {
  daemon?: FakeDaemon;
  game?: FakeGame;
  overlay?: OverlayRun;
  cdp?: Cdp;
  dummy?: Dummy;
  release?: () => void;

  keep(part: Partial<Pick<Live, 'daemon' | 'game' | 'overlay' | 'cdp' | 'dummy'>>): void {
    Object.assign(this, part);
  }

  async end(): Promise<void> {
    this.release?.();
    this.cdp?.close();
    killTree(this.overlay?.child);
    await this.game?.stop();
    killTree(this.dummy?.child);
    await this.daemon?.close();
    await createClock().wait(500);
    this.dummy?.remove();
    if (this.overlay !== undefined) {
      rmSync(this.overlay.home, { recursive: true, force: true });
    }
  }
}

const shot = async (run: DesktopRun, game: FakeGame, name: string): Promise<void> => {
  const file = join(run.deps.out, `${name}.png`);
  await game.command('shot', { path: file });
  run.evidence.push(file);
};

/** Fake game up and in front, overlay started and attached, its page reachable over CDP. */
const bringUp = async (
  run: DesktopRun,
  live: Live,
): Promise<{ readonly checks: Check[]; readonly up: Up }> => {
  const prices: FakeRequest[] = [];
  const daemon = await startDaemon(answerOf(run.paths.answers, run.s.answerCase).body, prices);
  live.keep({ daemon });
  if (run.s.kind === 'overlay-old-overlay') {
    live.keep({ dummy: startDummy(run.deps.spawn, OLD_OVERLAY_IMAGE) });
  }
  const game = await startFakeGame({
    spawn: run.deps.spawn,
    electron: run.paths.electron,
    title: GAME_TITLE,
    itemText: run.item,
    bounds: GAME_BOUNDS,
    hidden: false,
    env: run.deps.env,
  });
  live.keep({ game });
  const focused = await game.focus();
  const overlay = startOverlay({
    spawn: run.deps.spawn,
    electron: run.paths.electron,
    mainJs: run.paths.mainJs,
    daemon,
    env: run.deps.env,
  });
  live.keep({ overlay });
  const attach = await poll(() => lineOf(overlay, 'overlay-attach'), START_MS);
  const port = await poll(() => overlay.devtoolsPort(), START_MS);
  const socket = port === null ? null : await poll(async () => overlayPageSocket(port), START_MS);
  if (socket === null) {
    throw new Error(`the overlay page never loaded: ${overlay.stderr().slice(-400)}`);
  }
  const cdp = await connectCdp(socket);
  live.keep({ cdp });
  await game.focus();
  const addonErrors = overlay.lines.filter((l) => l.sim === 'addon-error');
  const checks = [
    check('the fake game took the foreground', [1], { pass: focused, detail: 'focus()' }),
    check('electron-overlay-window attached to the game window', [1, 6], {
      pass: attach !== null && attach['hasAccess'] !== false,
      detail: JSON.stringify(attach),
    }),
    check('both native addons load in Electron 42', [6], {
      pass: addonErrors.length === 0,
      detail: JSON.stringify(addonErrors),
    }),
  ];
  return { checks, up: { game, overlay, cdp, prices } };
};

const priceChecks = async (run: DesktopRun, up: Up): Promise<Check[]> => {
  const { game, overlay, cdp, prices } = up;
  const want = answerOf(run.paths.answers, run.s.answerCase).copy;
  const panel = await poll(async () => {
    const view = Panel.safeParse(await cdp.evaluate(PANEL_VIEW));
    return view.success && view.data?.classes.includes('ew-view-ok') === true ? view.data : null;
  }, STEP_MS);
  await cdp.evaluate(`console.log(${JSON.stringify(WINDOWS_PROBE)})`);
  await createClock().wait(500);
  await shot(run, game, 'panel');
  const body = prices[0] === undefined ? null : parseJson(prices[0].body, PriceBody, 'price body');
  const sent =
    body?.ok === true &&
    body.value.game === 'poe2' &&
    body.value.itemText.trim() === run.item.trim();
  const autoCopied = await poll(
    async () => ((await game.clipboard()) === want ? want : null),
    STEP_MS,
  );
  const clip = autoCopied ?? (await game.clipboard());
  const shown = JSON.stringify(lineOf(overlay, 'windows')?.['windows'] ?? null);
  const fired = count(overlay, 'hotkey-fired');
  const keydowns = count(overlay, 'hook-keydown');
  return [
    check('the price hotkey fired through the OS', [2, 6], {
      pass: fired > 0,
      detail: `${String(fired)} fired`,
    }),
    check('uiohook-napi saw the injected keys', [2, 6], {
      pass: keydowns > 0,
      detail: `${String(keydowns)} keydowns`,
    }),
    check('APT pressed Ctrl+C at the game window', [3], {
      pass: game.events.some((e) => e.event === 'copy'),
      detail: `${String(game.events.filter((e) => e.event === 'copy').length)} copy events`,
    }),
    check('the daemon got one /price for poe2 with the item text', [3], {
      pass: prices.length === 1 && sent,
      detail: `${String(prices.length)} requests`,
    }),
    check('the panel draws the ok answer', [1], {
      pass: panel?.drawn === true,
      detail: JSON.stringify(panel),
    }),
    check('the overlay window is visible', [1], {
      pass: shown.includes('"visible":true'),
      detail: shown,
    }),
    check('auto-copy left the shown price on the clipboard', [4], {
      pass: clip === want,
      detail: `${clip.slice(0, 40)} (want ${want})`,
    }),
  ];
};

const oldOverlayChecks = async (up: Up, before: string): Promise<Check[]> => {
  const { game, overlay, prices } = up;
  await createClock().wait(QUIET_MS);
  const notice = lineOf(overlay, 'notice');
  const clip = await game.clipboard();
  const registered = count(overlay, 'hotkey-registered');
  return [
    check('the old-overlay notice was shown', [5], {
      pass: notice?.['message'] === OLD_OVERLAY_NOTICE,
      detail: JSON.stringify(notice),
    }),
    check('no hotkey registered', [5], {
      pass: registered === 0,
      detail: `${String(registered)} registered`,
    }),
    check('the hotkey sent no /price', [5], {
      pass: prices.length === 0,
      detail: `${String(prices.length)} requests`,
    }),
    check('the clipboard is untouched', [5], { pass: clip === before, detail: clip.slice(0, 40) }),
  ];
};

/** Waits for the hotkeys (price) or the notice (old overlay) before the key goes down. */
const settle = async (run: DesktopRun, up: Up): Promise<Check[]> => {
  if (run.s.kind === 'overlay-price') {
    const registered = await poll(() => lineOf(up.overlay, 'hotkey-registered'), START_MS);
    return [
      check('the price hotkey is registered once the game is active', [1, 2], {
        pass: registered !== null,
        detail: JSON.stringify(registered),
      }),
    ];
  }
  await poll(() => lineOf(up.overlay, 'notice'), START_MS);
  await shot(run, up.game, 'notice');
  await up.game.focus();
  await createClock().wait(QUIET_MS);
  return [];
};

const keepEvidence = (run: DesktopRun, up: Up): void => {
  const log = join(run.deps.out, 'overlay-stderr.log');
  writeFileSync(log, up.overlay.stderr());
  run.evidence.push(log);
  const first = up.prices[0];
  if (first !== undefined) {
    const file = join(run.deps.out, 'price-request.json');
    writeFileSync(file, first.body);
    run.evidence.push(file);
  }
};

/** Runs one overlay scenario; every process it started is ended by PID tree before it returns. */
export const runDesktop = async (run: DesktopRun): Promise<Check[]> => {
  assertIsolated(run.deps.env);
  const live = new Live();
  try {
    const { checks, up } = await bringUp(run, live);
    checks.push(...(await settle(run, up)));
    const before = `ew-sim ${run.s.name} before`;
    await up.game.command('set-clip', { text: before });
    const keydownsBefore = count(up.overlay, 'hook-keydown');
    live.release = await pressHotkey(run.s.hotkey, run.deps.env);
    const reached = await poll(
      () => (count(up.overlay, 'hook-keydown') > keydownsBefore ? true : null),
      INPUT_MS,
    );
    if (reached === null) {
      // A minimized sandbox client may stop the guest's rendering and input (as RDP's SuppressWhenMinimized): no wait on.
      checks.push(
        check('the sent keys reached the guest desktop', run.s.proves, {
          pass: false,
          detail: `input sent but no hook event within ${String(INPUT_MS / 1000)} s: the guest desktop takes no input, likely its client window is minimized`,
        }),
      );
      keepEvidence(run, up);
      return checks;
    }
    checks.push(
      ...(run.s.kind === 'overlay-price'
        ? await priceChecks(run, up)
        : await oldOverlayChecks(up, before)),
    );
    keepEvidence(run, up);
    return checks;
  } finally {
    await live.end();
  }
};
