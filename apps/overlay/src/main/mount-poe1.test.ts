// @layer unit. S24 R2-R4, R23, R24, AC2, AC17, AC18: the start's choice after APT's lock fixes the profile, its static
// root, its user-data folder and its host config; a start refused the lock runs no choice. Fake Electron app, open
// windows and disk; ready never comes, so nothing past the choice runs.
import { afterEach, describe, expect, it } from 'vitest';
import type { OpenWindow } from './game-choice/detect.ts';
import { memoryDisk } from './game-choice/memory-disk.testkit.ts';
import {
  buildHostConfig,
  copyModsKey,
  currentProfile,
  EW_PROFILE,
  fixProfile,
  staticRoot,
} from './host-config.ts';
import { NoWindow } from './launcher/no-window.testkit.ts';
import { trayActions } from './launcher/tray-actions.ts';
import { mountEw } from './mount.ts';
import { guardOldOverlay, OLD_OVERLAY_NOTICE } from './old-overlay.ts';

const APP_DATA = 'C:\\Users\\someone\\AppData\\Roaming';
const CHOICE = 'C:\\Users\\someone\\AppData\\Local\\ExileWorkbench\\overlay-game.json';
const MAIN = 'C:\\ew\\.build\\vendor\\apt\\main\\dist';
// APT's own host config as its renderer sends it: APT members only, nothing of EE2's.
const APT_CONFIG = {
  shortcuts: [{ shortcut: 'Ctrl + D', action: { type: 'copy-item', target: 'price-check' } }],
  windowTitle: 'Path of Exile',
  language: 'en',
  clientLog: null,
  gameConfig: null,
  overlayKey: 'Shift + Space',
  restoreClipboard: false,
} as const;

const unread = (): never => {
  throw new Error('read before ready');
};

/** A fake Electron start: every app call, window read and choice write recorded in order; ready never comes. */
const fakeStart = (args: readonly string[], windows: readonly OpenWindow[] = []) => {
  const calls: string[] = [];
  const notices: string[] = [];
  const files = new Map<string, string>();
  const paths = new Map([['appData', APP_DATA]]);
  const slot: string[] = [];
  const ew = mountEw(
    { server: unread, windowEvents: unread, events: unread },
    {
      app: {
        getPath: (name) => paths.get(name) ?? unread(),
        setPath: (name, path) => {
          calls.push(`setPath ${name} ${path}`);
          paths.set(name, path);
        },
        whenReady: async () => new Promise<void>(() => undefined),
        getAppPath: unread,
        exit: (code) => {
          calls.push(`exit ${String(code)}`);
        },
        relaunch: unread,
        quit: unread,
      },
      showNotice: (text) => notices.push(text),
      autoSwitchSlot: {
        quitting: () => slot.includes('quit'),
        startAfter: (_started, taken) =>
          slot.push(`startAfter ${taken === null ? 'none' : 'taken'}`),
        quit: () => slot.push('quit'),
      },
      electron: {
        BrowserWindow: NoWindow,
        app: { once: () => undefined },
        session: { fromPartition: unread },
        shell: { openExternal: unread },
      },
      start: {
        args,
        windows: () => {
          calls.push('windows read');
          return { ok: true, value: windows };
        },
        disk: memoryDisk(files, { onWrite: (path) => calls.push(`write ${path}`) }),
        processes: unread,
        askGame: unread,
      },
    },
  );
  /** apt/0001's lines around APT's lock (apt-mount.test.ts pins them in the patch). */
  const aptLock = ({ held }: { readonly held: boolean }): void => {
    calls.push(`lock sees userData ${paths.get('userData') ?? ''}`);
    if (!held) {
      calls.push('exit');
    }
    if (held) {
      ew.afterLock();
    }
  };
  return { aptLock, calls, notices, files, userData: () => paths.get('userData'), ew, slot };
};

afterEach(() => {
  fixProfile('poe2');
});

describe('profile at start', () => {
  it('--game=poe1 serves main/poe1, takes the ExileWorkbench-overlay-poe1 folder and hands Shortcuts APT own host config with Ctrl, and --game=poe2 keeps all three as today', () => {
    const poe1 = fakeStart(['main.js', '--game=poe1']);

    poe1.aptLock({ held: true });

    expect(poe1.calls[1]).toBe(`lock sees userData ${APP_DATA}\\ExileWorkbench-overlay`);
    expect(staticRoot(MAIN)).toBe(`${MAIN}\\poe1`);
    expect(poe1.userData()).toBe(`${APP_DATA}\\ExileWorkbench-overlay-poe1`);
    expect(buildHostConfig(APT_CONFIG, { documents: 'C:\\Docs' })).toBe(APT_CONFIG);
    expect(copyModsKey({ configured: 'Alt', profile: EW_PROFILE })).toBe('Ctrl');
    expect(trayActions().switchLabel()).toBe('Switch to PoE2');
    expect(poe1.files.get(CHOICE)).toBe('{"v":1,"game":"poe1"}\n');

    const poe2 = fakeStart(['main.js', '--game=poe2']);
    poe2.aptLock({ held: true });

    expect(currentProfile()).toBe('poe2');
    expect(staticRoot(MAIN)).toBe(`${MAIN}\\poe2`);
    expect(poe2.userData()).toBe(`${APP_DATA}\\ExileWorkbench-overlay`);
    expect(poe2.calls.filter((c) => c.startsWith('setPath userData'))).toEqual([
      `setPath userData ${APP_DATA}\\ExileWorkbench-overlay`,
    ]);
    const mapped = buildHostConfig(APT_CONFIG, { documents: 'C:\\Docs' });
    expect(mapped).not.toBe(APT_CONFIG);
    expect(mapped.windowTitle).toBe('Path of Exile');
    expect(mapped.gameConfig).toBe(
      'C:\\Docs\\My Games\\Path of Exile 2\\poe2_production_Config.ini',
    );
    expect(copyModsKey({ configured: 'Alt', profile: EW_PROFILE })).toBe('Alt');
  });

  it('a bad --game= value refuses the start with one notice and exit 1, writing no choice', () => {
    const bad = fakeStart(['main.js', '--game=poe3']);

    bad.aptLock({ held: true });

    expect(bad.notices).toEqual([
      '--game=poe3 is not a game this overlay knows: --game=poe1, --game=poe2',
    ]);
    expect(bad.calls.at(-1)).toBe('exit 1');
    expect(bad.files.size).toBe(0);
    expect(currentProfile()).toBe('poe2');
  });

  it('the host config apt/0003 takes from the mount carries the running game window title the start read: a suffixed one as shown, the default with no game', () => {
    const suffixed = fakeStart(
      ['main.js'],
      [{ image: 'PathOfExileSteam.exe', title: 'Path of Exile 2 (1.0.0)' }],
    );
    const none = fakeStart(['main.js', '--game=poe2']);
    const docs = { documents: 'C:\\Docs' };

    suffixed.aptLock({ held: true });
    const suffixedTitle = suffixed.ew.hostConfig({}, docs).windowTitle;
    none.aptLock({ held: true });
    const noneTitle = none.ew.hostConfig({}, docs).windowTitle;

    expect([suffixedTitle, noneTitle]).toEqual(['Path of Exile 2 (1.0.0)', 'Path of Exile 2']);
  });
});

describe('single instance', () => {
  it('a start refused the lock exits before the choice with no choice file, no window read, no presence and userData still ExileWorkbench-overlay, and a start that gets it runs the choice after the lock call and moves userData only after it', () => {
    const refused = fakeStart(['main.js', '--game=poe1']);

    refused.aptLock({ held: false });

    expect(refused.calls).toEqual([
      `setPath userData ${APP_DATA}\\ExileWorkbench-overlay`,
      `lock sees userData ${APP_DATA}\\ExileWorkbench-overlay`,
      'exit',
    ]);
    expect(refused.files.size).toBe(0);
    expect(refused.userData()).toBe(`${APP_DATA}\\ExileWorkbench-overlay`);
    expect(currentProfile()).toBe('poe2');

    const held = fakeStart(['main.js', '--game=poe1']);

    held.aptLock({ held: true });

    expect(held.calls).toEqual([
      `setPath userData ${APP_DATA}\\ExileWorkbench-overlay`,
      `lock sees userData ${APP_DATA}\\ExileWorkbench-overlay`,
      'windows read',
      `write ${CHOICE}.tmp`,
      `setPath userData ${APP_DATA}\\ExileWorkbench-overlay-poe1`,
    ]);
  });
});

describe('old overlay under poe1', () => {
  it('with APT Plus.exe running a poe1 start registers no hotkey and shows the S6 R28 notice', async () => {
    const start = fakeStart(['main.js', '--game=poe1']);
    start.aptLock({ held: true });
    const notices: string[] = [];
    let hotkeys = 0;

    const outcome = await guardOldOverlay({
      tasklist: async () =>
        Promise.resolve({ ok: true, value: '"APT Plus.exe","7720","Console","1","9 K"\r\n' }),
      registerHotkeys: () => {
        hotkeys += 1;
      },
      showNotice: (text) => notices.push(text),
      log: () => undefined,
    });

    expect(currentProfile()).toBe('poe1');
    expect({ outcome, hotkeys, notices }).toEqual({
      outcome: 'old-overlay',
      hotkeys: 0,
      notices: [OLD_OVERLAY_NOTICE],
    });
  });
});

describe('quit and the auto-switch (review T1, W1)', () => {
  it('the choice hands the slot its switch after the lock, and the quit stops the poll first, before ready ever came', () => {
    const start = fakeStart(['main.js', '--game=poe1']);
    start.aptLock({ held: true });

    start.ew.quit().catch(() => undefined);

    expect(start.slot).toEqual(['startAfter taken', 'quit']);
  });
});
