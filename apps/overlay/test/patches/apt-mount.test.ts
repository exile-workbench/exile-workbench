// @layer budget (one patched APT tree per file: a copy of vendor/apt and a git apply, over the module cap beside the other patch files).
// S6 R10, R12, S24 R23, AC3: apt/0001 adds only the mountEw call at the top of APT's main.ts, the one ew.afterLock() call right after APT's lock check and one quit call, plus the one AppTray.ts hunk set that takes the tray tooltip and menu title from trayTitle(), and mountEw sets the user-data folder to ExileWorkbench-overlay before ready.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LauncherWindow } from '../../src/main/launcher/configure-window.ts';
import { mountEw } from '../../src/main/mount.ts';
import { applyPatches } from '../harness/patched-tree.ts';

const repo = fileURLToPath(new URL('../../../../', import.meta.url));
const PATCH = '0001-mount-ew-main.patch';
const APP_DATA = 'C:\\Users\\someone\\AppData\\Roaming';
const TREE_MAX_MS = loadScaledMs(60_000);

const changedLines = (patch: string, sign: '+' | '-'): string[] =>
  patch
    .split(/\r?\n/u)
    .filter((line) => line.startsWith(sign) && !line.startsWith(`${sign}${sign}${sign}`))
    .map((line) => line.slice(1).trim())
    .filter((line) => line !== '');

/** The patch's part for one file: from its `diff --git` line to the next. */
const sectionOf = (patch: string, file: string): string => {
  const parts = patch.split(/^(?=diff --git )/mu);
  return parts.find((part) => part.startsWith(`diff --git a/${file} `)) ?? '';
};

describe('apt 0001', () => {
  // One patched tree per file, made in the hook (a copy of vendor/apt and a git apply), never inside a test's bound;
  // the tests only read it. Its bound is a hang guard on real disk work, scaled by the gate's load factor.
  const made = { tree: '' };
  beforeAll(async () => {
    made.tree = await applyPatches('apt', [PATCH]);
  }, TREE_MAX_MS);
  afterAll(() => {
    rmSync(made.tree, { recursive: true, force: true });
  });

  it('the patch adds one mountEw call at the top of main.ts, one afterLock call after the lock check and one quit call and everything else lives in apps/overlay/src/main', () => {
    const whole = readFileSync(join(repo, 'patches', 'apt', PATCH), 'utf8');
    const files = [...whole.matchAll(/^diff --git a\/(\S+) /gmu)].map((m) => m[1]);
    expect(files).toEqual(['main/src/main.ts', 'main/src/AppTray.ts']);
    const patch = sectionOf(whole, 'main/src/main.ts');
    expect(changedLines(patch, '-')).toEqual([]);
    const added = changedLines(patch, '+');
    const imports = added.filter((line) => line.startsWith('import '));
    const statements = added.filter((line) => !line.startsWith('import '));
    expect(statements).toHaveLength(3);
    expect(statements.filter((line) => line.includes('mountEw('))).toHaveLength(1);
    expect(statements.filter((line) => line.includes('ew.quit()'))).toHaveLength(1);
    // S24 R23: the choice runs only once the lock is held, never in a refused second start.
    expect(statements.filter((line) => line.includes('ew.afterLock()'))).toEqual([
      'if (app.hasSingleInstanceLock()) { ew.afterLock() }',
    ]);
    expect(imports).toHaveLength(2);

    const main = readFileSync(join(made.tree, 'main', 'src', 'main.ts'), 'utf8');
    // The import resolves, from the built copy at .build/vendor/apt/main/src, to our mount.ts.
    const from = /import \{ mountEw \} from '([^']+)'/u.exec(main)?.[1] ?? '';
    const target = resolve(repo, '.build', 'vendor', 'apt', 'main', 'src', `${from}.ts`);
    expect(target).toBe(join(repo, 'apps', 'overlay', 'src', 'main', 'mount.ts'));
    expect(existsSync(target)).toBe(true);
    // The mount runs before anything of APT's start: the single-instance lock reads userData.
    const mount = main.indexOf('mountEw({');
    expect(mount).toBeGreaterThan(main.lastIndexOf('\nimport '));
    expect(mount).toBeLessThan(main.indexOf('app.requestSingleInstanceLock()'));
    expect(mount).toBeLessThan(main.indexOf("app.on('ready'"));
    const lock = main.indexOf('app.requestSingleInstanceLock()');
    const afterLock = main.indexOf('ew.afterLock()');
    expect(afterLock).toBeGreaterThan(lock);
    expect(afterLock).toBeLessThan(main.indexOf("app.on('ready'"));
    expect(main.slice(lock, afterLock)).toContain('app.exit()');
    // The event pipe it hands over is APT's own, imported from ./server (F3b's item-text log).
    expect(main).toContain('events: () => eventPipe');
    expect(main).toMatch(/import \{[^}]*\beventPipe\b[^}]*\} from '\.\/server'/u);
  });

  it("the AppTray part is exactly one hunk set: trayTitle() for APT's tooltip and atop the menu, nothing else", () => {
    const whole = readFileSync(join(repo, 'patches', 'apt', PATCH), 'utf8');
    const patch = sectionOf(whole, 'main/src/AppTray.ts');
    // Untrimmed, blank lines kept: a whitespace or blank-line change fails too.
    const raw = (sign: '+' | '-') =>
      patch
        .split(/\r?\n/u)
        .filter((line) => line.startsWith(sign) && !line.startsWith(`${sign}${sign}${sign}`));
    expect(raw('-')).toEqual([
      '-    this.tray.setToolTip(`Awakened PoE Trade v${app.getVersion()}`)',
    ]);
    expect(raw('+')).toEqual([
      "+import { trayTitle } from '../../../../../apps/overlay/src/main/tray-title'",
      '+    this.tray.setToolTip(trayTitle())',
      '+      { label: trayTitle(), enabled: false },',
      "+      { type: 'separator' },",
    ]);

    // The patched file is the stock one with exactly these three edits.
    const stock = readFileSync(join(repo, 'vendor', 'apt', 'main', 'src', 'AppTray.ts'), 'utf8');
    const edits: readonly (readonly [string, string])[] = [
      [
        "import type { ServerEvents } from './server'\n",
        "import type { ServerEvents } from './server'\nimport { trayTitle } from '../../../../../apps/overlay/src/main/tray-title'\n",
      ],
      [
        'this.tray.setToolTip(`Awakened PoE Trade v${app.getVersion()}`)',
        'this.tray.setToolTip(trayTitle())',
      ],
      [
        'Menu.buildFromTemplate([\n',
        "Menu.buildFromTemplate([\n      { label: trayTitle(), enabled: false },\n      { type: 'separator' },\n",
      ],
    ];
    const expected = edits.reduce((text, [from, to]) => {
      expect(text.split(from)).toHaveLength(2);
      return text.replace(from, to);
    }, stock);
    expect(readFileSync(join(made.tree, 'main', 'src', 'AppTray.ts'), 'utf8')).toBe(expected);
  });

  it('the user-data path ends in ExileWorkbench-overlay before ready', () => {
    const calls: string[] = [];
    const unread = (): never => {
      throw new Error('a getter was read before ready');
    };
    mountEw(
      { server: unread, windowEvents: unread, events: unread },
      {
        app: {
          getPath: (name) => {
            calls.push(`getPath ${name}`);
            return APP_DATA;
          },
          setPath: (name, path) => {
            calls.push(`setPath ${name} ${path}`);
          },
          // ready never comes in this test: nothing past the user-data folder may run.
          whenReady: async () => {
            calls.push('whenReady');
            return new Promise<void>(() => undefined);
          },
          getAppPath: unread,
          exit: unread,
          relaunch: unread,
          quit: unread,
        },
        showNotice: unread,
        electron: {
          BrowserWindow: class implements LauncherWindow {
            readonly loadURL = unread;
            readonly show = unread;
            readonly focus = unread;
            readonly hide = unread;
            readonly destroy = unread;
            readonly isDestroyed = unread;
            readonly once = unread;
            readonly on = unread;
            readonly webContents = {
              on: unread,
              setWindowOpenHandler: unread,
              executeJavaScript: unread,
            };
          },
          app: { once: () => undefined },
          session: { fromPartition: unread },
          shell: { openExternal: unread },
        },
      },
    );
    expect(calls).toEqual([
      'getPath appData',
      `setPath userData ${APP_DATA}\\ExileWorkbench-overlay`,
      'whenReady',
    ]);
  });
});
