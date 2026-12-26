// @layer module. S6 R28, AC28: while the old overlay is reported running, or its check failed, the patched APT main hands Shortcuts no shortcut and no stash scroll, so no hotkey registers and the wheel hook stays idle, while the rest of the host config applies. S39 R1-R3: every copy key tells our screen price of the press, and the one it takes as its own sends no key and reads no clipboard.
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Result } from '@exile-workbench/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { bundleFrom, OWN_MAIN_ALIASES } from '../harness/bundle-ee2-module.ts';
import {
  FAKE_KEY,
  fakeOf,
  itemOf,
  writeFakeClipboard,
  type Fake,
} from '../harness/host-clipboard.ts';
import { applyPatches } from '../harness/patched-tree.ts';
import { flush, loadScaledMs } from '@exile-workbench/config/testing';

const repo = fileURLToPath(new URL('../../../../', import.meta.url));
const HOST_CONFIG = join(repo, 'apps', 'overlay', 'src', 'main', 'host-config.ts');
const MAIN_IMPORT = '../../../../../apps/overlay/src/main/';
const SHORTCUTS_IMPORT = `../${MAIN_IMPORT}host-config`;
const UPDATE_HOST_CONFIG = 'CLIENT->MAIN::update-host-config';

/** The stubs of APT main's own modules and our mount, recording into globalThis.ewMain. */
const FAKES = {
  'electron.cjs': `const s = () => globalThis.ewMain;
module.exports = {
  app: { requestSingleInstanceLock: () => true, hasSingleInstanceLock: () => true, exit() {}, disableHardwareAcceleration() {}, enableSandbox() {},
    on: (name, fn) => { s().appHandlers[name] = fn }, once() {}, getPath: () => 'C:\\\\Docs', getVersion: () => '0' },
  ...require('./clipboard.cjs'),
  screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
  globalShortcut: { register: (key, press) => { s().registered.push(key); s().press = press; return true }, unregister() {}, unregisterAll() {} },
};`,
  'uiohook.cjs': `module.exports = {
  UiohookKey: { Ctrl: 29, Alt: 56, Shift: 42, C: 46, D: 32, ArrowLeft: 57419, ArrowRight: 57421 },
  uIOhook: {
    on: (name, fn) => { if (name === 'wheel') globalThis.ewMain.onWheel = fn },
    start() {}, keyToggle: (key, dir) => { globalThis.ewMain.toggles.push(dir + ' ' + key) }, keyTap: (key) => { globalThis.ewMain.taps.push(key) },
  },
};`,
  'server.cjs': `const s = () => globalThis.ewMain;
module.exports = {
  eventPipe: { onEventAnyClient: (name, fn) => { s().events[name] = fn }, sendEventTo: (_to, event) => { s().sent.push(event) } },
  server: {},
  startServer: async () => 4000,
};`,
  'classes.cjs': `class Plain {}
module.exports = {
  Logger: class { write(line) { globalThis.ewMain.logged.push(line) } },
  GameWindow: class { constructor() { this.isActive = true } on(name, fn) { if (name === 'active-change') globalThis.ewMain.onActive = fn } },
  OverlayWindow: class { updateOpts() { globalThis.ewMain.applied.push('overlay') } loadAppPage() {} },
  GameConfig: class { constructor() { this.showModsKey = 'Alt' } readConfig() { globalThis.ewMain.applied.push('game-config') } },
  AppUpdater: class { checkAtStartup() {} },
  AppTray: Plain, OverlayVisibility: Plain, HttpProxy: Plain,
  WidgetAreaTracker: class { removeListeners() {} },
  GameLogWatcher: class { restart() { globalThis.ewMain.applied.push('client-log') } },
  OverlayController: { events: { on() {} } },
  OcrWorker: { create: async () => ({ updateOptions() {} }) },
  attachSetClipboard() {},
  mountEw: () => ({
    afterLock() {},
    quit: async () => undefined,
    daemon: async () => ({ kind: 'failed', reason: 'not started' }),
    hotkeyCheck: async () => globalThis.ewMain.check,
    hostConfig: (cfg) => cfg,
    screenPrice: (host) => ({
      isOff: (action) => globalThis.ewMain.off === action.target,
      press: (action) => {
        const s = globalThis.ewMain;
        s.screen.push([action.target, typeof host.window.on, typeof host.input.on]);
        return s.ours === action.target;
      },
    }),
  }),
};`,
} as const;

/** The imports of main.ts and Shortcuts.ts that become classes.cjs. */
const STUBBED = [
  './RemoteLogger',
  './windowing/GameWindow',
  './windowing/OverlayWindow',
  './host-files/GameConfig',
  './AppUpdater',
  './AppTray',
  './windowing/OverlayVisibility',
  './host-files/GameLogWatcher',
  './proxy',
  'electron-overlay-window',
  '../windowing/WidgetAreaTracker',
  '../vision/link-main',
  './text-box',
  `${MAIN_IMPORT}mount`,
  `${MAIN_IMPORT}set-clipboard`,
] as const;

type Outcome = 'hotkeys' | 'old-overlay';

type MainState = {
  /** What the mount's old-overlay check answers. */
  check: Result<Outcome, string>;
  registered: string[];
  /** Keys APT tapped: the wheel hook's and the copy's. */
  taps: number[];
  /** Keys APT pressed or let go, as `up 32`. */
  toggles: string[];
  /** The events main sent to the page. */
  sent: unknown[];
  /** The last registered shortcut's handler. */
  press: (() => void) | null;
  /** The target of the action our screen price calls switched off. */
  off: string | null;
  /** The target of the action our screen price takes as its own. */
  ours: string | null;
  /** The presses our screen price was told of. */
  screen: unknown[];
  /** The rest of the host config main applied: overlay key, Client.txt watcher, game config. */
  applied: string[];
  logged: string[];
  /** Shortcuts' wheel listener on uiohook. */
  onWheel: ((e: unknown) => void) | null;
  appHandlers: Record<string, (() => Promise<void>) | undefined>;
  events: Record<string, ((payload: unknown) => Promise<void>) | undefined>;
  /** GameWindow's `active-change` listener, as Shortcuts registered it. */
  onActive: ((...args: readonly unknown[]) => void) | null;
};

const mainState = (): MainState => {
  const state: MainState = {
    check: { ok: true, value: 'old-overlay' },
    registered: [],
    taps: [],
    toggles: [],
    sent: [],
    press: null,
    off: null,
    ours: null,
    screen: [],
    applied: [],
    logged: [],
    onWheel: null,
    appHandlers: {},
    events: {},
    onActive: null,
  };
  Reflect.set(globalThis, 'ewMain', state);
  return state;
};

/** Bundles the patched main.ts with its real Shortcuts and our real host-config, every other import stubbed. */
const loadMain = async (tree: string): Promise<void> => {
  const fakes = join(tree, '.ew-fakes');
  writeFakeClipboard(tree);
  for (const [name, text] of Object.entries(FAKES)) {
    writeFileSync(join(fakes, name), text);
  }
  const classes = join(fakes, 'classes.cjs');
  await bundleFrom(tree, join('main', 'src', 'main.ts'), {
    ...Object.fromEntries(STUBBED.map((name) => [name, classes])),
    electron: join(fakes, 'electron.cjs'),
    'uiohook-napi': join(fakes, 'uiohook.cjs'),
    './server': join(fakes, 'server.cjs'),
    [`${MAIN_IMPORT}host-config`]: HOST_CONFIG,
    [SHORTCUTS_IMPORT]: HOST_CONFIG,
    ...OWN_MAIN_ALIASES,
  });
};

/** The handler main registered for an event; the bundle's setTimeout registers it after `ready`. */
const handlerOf = async (
  state: MainState,
  name: string,
): Promise<(payload: unknown) => Promise<void>> =>
  vi.waitFor(() => {
    const handler = state.events[name];
    if (handler === undefined) {
      throw new Error(`${name} not registered yet`);
    }
    return handler;
  });

/** The game window turns active: Shortcuts registers its actions on the next tick. */
const activate = async (state: MainState): Promise<void> => {
  if (state.onActive === null) {
    throw new Error('Shortcuts took no active-change listener');
  }
  state.onActive(true);
  // Shortcuts registers on process.nextTick: a tick queued after it runs once it is done.
  await new Promise<void>((done) => {
    process.nextTick(done);
  });
};

/** A Ctrl + wheel turn over the game window, outside the stash: APT's stash scroll taps an arrow key. */
const ctrlWheel = (state: MainState): void => {
  if (state.onWheel === null) {
    throw new Error('Shortcuts took no wheel listener');
  }
  state.onWheel({ ctrlKey: true, rotation: 1, x: 5000, y: 500 });
};

// stashScroll on, as EE2's default: the gate must turn it off, not the config.
const CONFIG = {
  shortcuts: [{ shortcut: 'Alt + D', action: { type: 'copy-item', target: 'price-check' } }],
  stashScroll: true,
} as const;

const ITEM = itemOf('Doom Loop');

describe('apt 0003 old overlay', () => {
  let tree = '';
  let state: MainState;
  let update: (payload: unknown) => Promise<void>;
  /** Hands main the config under the given check, turns the game window active and turns the wheel once. */
  const applyUnder = async (check: Result<Outcome, string>): Promise<void> => {
    state.check = check;
    state.registered.length = 0;
    state.taps.length = 0;
    state.applied.length = 0;
    state.logged.length = 0;
    await update(CONFIG);
    await activate(state);
    ctrlWheel(state);
  };
  /** The last registered key pressed, `then`, an item landing on the clipboard, and the time a copy is waited for. */
  const pressWithCopy = async (then: () => Promise<unknown> = flush): Promise<Fake> => {
    const fake = fakeOf('counts');
    Reflect.set(globalThis, FAKE_KEY, fake);
    state.screen.length = 0;
    state.taps.length = 0;
    state.toggles.length = 0;
    state.sent.length = 0;
    vi.useFakeTimers();
    state.press?.();
    await then();
    fake.text = ITEM;
    await vi.advanceTimersByTimeAsync(1000);
    return fake;
  };
  beforeAll(async () => {
    tree = await applyPatches('apt');
    state = mainState();
    Reflect.set(globalThis, FAKE_KEY, fakeOf('counts'));
    await loadMain(tree);
    const ready = state.appHandlers['ready'];
    if (ready === undefined) {
      throw new Error('main registered no ready handler');
    }
    await ready();
    update = await handlerOf(state, UPDATE_HOST_CONFIG);
  }, loadScaledMs(120_000));
  afterEach(() => {
    vi.useRealTimers();
  });
  afterAll(() => {
    rmSync(tree, { recursive: true, force: true });
  });

  it('with the old overlay reported running the patched main registers no shortcut and the wheel taps no key', async () => {
    await applyUnder({ ok: true, value: 'old-overlay' });

    expect(state.registered).toEqual([]);
    expect(state.taps).toEqual([]);
  });

  it('with the check passed the same config registers the shortcut and the wheel taps the right arrow', async () => {
    await applyUnder({ ok: true, value: 'hotkeys' });

    expect(state.registered).toEqual(['Alt+D']);
    expect(state.taps).toEqual([57421]);
  });

  it('a key our screen price calls off is left to the game (S39 R1)', async () => {
    state.off = 'price-check';
    await applyUnder({ ok: true, value: 'hotkeys' });
    state.off = null;

    expect(state.registered).toEqual([]);
  });

  it("a press of the screen price's own key presses no key, lets none go and reads no clipboard (S39 R1, R2)", async () => {
    await applyUnder({ ok: true, value: 'hotkeys' });
    state.ours = 'price-check';
    const { reads } = await pressWithCopy();
    state.ours = null;

    expect(state.screen).toEqual([['price-check', 'function', 'function']]);
    expect(state.taps).toEqual([]);
    expect(state.toggles).toEqual([]);
    expect(reads).toEqual([]);
  });

  it('the screen key pressed while an older price key waits for its copy takes its place: the copy opens no price (S6 R47, S39 R4)', async () => {
    await applyUnder({ ok: true, value: 'hotkeys' });
    await pressWithCopy(async () => {
      await vi.advanceTimersByTimeAsync(62);
      state.ours = 'price-check';
      state.press?.();
      await vi.advanceTimersByTimeAsync(46);
    });
    state.ours = null;

    expect(state.screen).toHaveLength(2);
    expect(state.sent).toEqual([]);
  });

  it('any other copy key tells the screen price of its press, sends the copy and reads the clipboard (S39 R3)', async () => {
    await applyUnder({ ok: true, value: 'hotkeys' });
    const { reads } = await pressWithCopy();

    expect(reads).toEqual([ITEM]);
    expect(state.screen).toEqual([['price-check', 'function', 'function']]);
    // uiohook's C, after the D and the Alt of the hotkey are let go.
    expect(state.taps).toEqual([46]);
    expect(state.toggles.slice(0, 2)).toEqual(['up 32', 'up 56']);
    expect(state.sent).toEqual([expect.objectContaining({ name: 'MAIN->CLIENT::item-text' })]);
  });

  it('a failed check registers no hotkey and no wheel tap, logs why, and still applies the rest of the host config', async () => {
    await applyUnder({ ok: false, error: 'tasklist start failed' });

    expect(state.registered).toEqual([]);
    expect(state.taps).toEqual([]);
    expect(state.applied).toEqual(['overlay', 'client-log', 'game-config']);
    expect(state.logged).toEqual([
      'error [ew] old-overlay check failed, no hotkey registered: tasklist start failed',
    ]);
  });
});
