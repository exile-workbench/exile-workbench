// @layer budget (one patched APT tree, one esbuild bundle per entry the tests read: over the module cap by the tree copy).
// S6 R12, AC32: apt/0003 keeps the advanced-copy key under PoE2, fills PoE2's game config, and the clipboard check takes an uncut gem.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildHostConfig } from '../../src/main/host-config.ts';
import { bundleFrom, OWN_MAIN_ALIASES } from '../harness/bundle-ee2-module.ts';
import { FAKE_KEY, fakeOf, writeFakeClipboard } from '../harness/host-clipboard.ts';
import { applyPatches } from '../harness/patched-tree.ts';
import { loadScaledMs } from '@exile-workbench/config/testing';

const repo = fileURLToPath(new URL('../../../../', import.meta.url));
const HOST_CONFIG = join(repo, 'apps', 'overlay', 'src', 'main', 'host-config.ts');
const SHORTCUTS_IMPORT = '../../../../../../apps/overlay/src/main/host-config';
const SHORTCUTS = join('main', 'src', 'shortcuts', 'Shortcuts.ts');
const GUARD = 'showModsKey = copyModsKey({ configured: showModsKey, profile: EW_PROFILE })';

/** The stubs of the native and Electron modules record into the test's state on globalThis.ewFake. */
const FAKES = {
  'electron.cjs': `module.exports = {
  ...require('./clipboard.cjs'),
  screen: {}, globalShortcut: { register: () => true, unregister() {}, unregisterAll() {} },
};`,
  'uiohook.cjs': `const s = () => globalThis.ewFake;
const UiohookKey = { Ctrl: 29, Alt: 56, Shift: 42, C: 46 };
module.exports = {
  UiohookKey,
  uIOhook: { keyToggle: (k, d) => s().keys.push(d + ' ' + k), keyTap: (k) => s().keys.push('tap ' + k), on() {} },
};`,
  'empty.cjs': 'module.exports = {};',
} as const;

type FakeState = { keys: string[] };

const fakeState = (): FakeState => {
  const state: FakeState = { keys: [] };
  Reflect.set(globalThis, 'ewFake', state);
  return state;
};

/** Calls target[name](...args) on a bundled value, which is untyped past the bundle edge. */
const call = (target: unknown, name: string, args: readonly unknown[]): unknown => {
  const fn: unknown =
    typeof target === 'object' && target !== null ? Reflect.get(target, name) : undefined;
  if (typeof fn !== 'function') {
    throw new Error(`${name} is not a function`);
  }
  return Reflect.apply(fn, target, args);
};

/** A patched APT tree with the stubs written beside it; the getter answers once beforeAll ran. */
const patchedTree = (): (() => string) => {
  let tree = '';
  beforeAll(async () => {
    tree = await applyPatches('apt');
    writeFakeClipboard(tree);
    Reflect.set(globalThis, FAKE_KEY, fakeOf('counts'));
    for (const [name, text] of Object.entries(FAKES)) {
      writeFileSync(join(tree, '.ew-fakes', name), text);
    }
  }, loadScaledMs(120_000));
  afterAll(() => {
    rmSync(tree, { recursive: true, force: true });
  });
  return () => tree;
};

/** Bundles a copy of Shortcuts.ts that exports the copy action, with or without the 0003 guard. */
const loadShortcuts = async (
  tree: string,
  opts: { guard: 'kept' | 'removed' },
): Promise<unknown> => {
  const source = readFileSync(join(tree, SHORTCUTS), 'utf8');
  const body = opts.guard === 'kept' ? source : source.replace(GUARD, "showModsKey = 'Ctrl'");
  const file = join('main', 'src', 'shortcuts', `shortcuts-${opts.guard}.ts`);
  writeFileSync(join(tree, file), `${body}\nexport { pressKeysToCopyItemText }\n`);
  const fakes = join(tree, '.ew-fakes');
  return bundleFrom(tree, file, {
    electron: join(fakes, 'electron.cjs'),
    'uiohook-napi': join(fakes, 'uiohook.cjs'),
    '../vision/link-main': join(fakes, 'empty.cjs'),
    '../windowing/WidgetAreaTracker': join(fakes, 'empty.cjs'),
    './text-box': join(fakes, 'empty.cjs'),
    // The temp tree sits outside .build/vendor/apt: the test pins where the import lands.
    [SHORTCUTS_IMPORT]: HOST_CONFIG,
    ...OWN_MAIN_ALIASES,
  });
};

describe('apt 0003', () => {
  const tree = patchedTree();

  it(
    'the copy action under the PoE2 profile with showModsKey Alt presses Alt, the same test fails with the guard removed, and with gameConfig null main reads poe2_production_Config.ini',
    async () => {
      const source = readFileSync(join(tree(), SHORTCUTS), 'utf8');
      expect(source).toContain(GUARD);
      // From the built copy at .build/vendor/apt/main/src/shortcuts the import reaches our host-config.ts.
      expect(source).toContain(`from '${SHORTCUTS_IMPORT}'`);
      const target = resolve(
        join(repo, '.build', 'vendor', 'apt', 'main', 'src', 'shortcuts'),
        `${SHORTCUTS_IMPORT}.ts`,
      );
      expect(target).toBe(HOST_CONFIG);
      expect(existsSync(target)).toBe(true);

      const state = fakeState();
      call(await loadShortcuts(tree(), { guard: 'kept' }), 'pressKeysToCopyItemText', [[], 'Alt']);
      expect(state.keys).toEqual(['down 29', 'down 56', 'tap 46', 'up 56', 'up 29']);

      // The control: APT's forced Ctrl alone, the Alt press is gone.
      state.keys = [];
      call(await loadShortcuts(tree(), { guard: 'removed' }), 'pressKeysToCopyItemText', [
        [],
        'Alt',
      ]);
      expect(state.keys).toEqual(['down 29', 'tap 46', 'up 29']);

      // gameConfig null: main hands GameConfig the path buildHostConfig filled, never APT's '' (its PoE1 guess).
      const main = readFileSync(join(tree(), 'main', 'src', 'main.ts'), 'utf8');
      // The game window's full title seen at start goes in, and the overlay attaches to the title that comes out.
      expect(main).toContain(
        "const cfg = ew.hostConfig(hostCfg, { documents: app.getPath('documents') })",
      );
      expect(main).toContain('overlay.updateOpts(cfg.overlayKey, cfg.windowTitle)');
      expect(main).toContain('gameConfig.readConfig(cfg.gameConfig)');
      expect(main).not.toContain("cfg.gameConfig ?? ''");
      expect(buildHostConfig({ gameConfig: null }, { documents: 'C:\\Docs' }).gameConfig).toMatch(
        /Path of Exile 2[\\/]poe2_production_Config\.ini$/u,
      );
    },
    loadScaledMs(60_000),
  );

  it("main serves EE2's renderer build as its static root", () => {
    const server = readFileSync(join(tree(), 'main', 'src', 'server.ts'), 'utf8');
    expect(server).toContain('path.join(staticRoot(__dirname), filePath)');
  });
});

describe('apt 0003 clipboard', () => {
  const tree = patchedTree();

  it(
    "an uncut-gem copy that starts with Rarity: passes main's clipboard check",
    async () => {
      const fake = fakeOf('counts');
      Reflect.set(globalThis, FAKE_KEY, fake);
      const mod = await bundleFrom(tree(), join('main', 'src', 'shortcuts', 'HostClipboard.ts'), {
        electron: join(tree(), '.ew-fakes', 'electron.cjs'),
        ...OWN_MAIN_ALIASES,
      });
      const HostClipboard = mod['HostClipboard'];
      if (typeof HostClipboard !== 'function') {
        throw new Error('HostClipboard is not a class');
      }
      const clipboard: unknown = Reflect.construct(HostClipboard, [{ write: () => undefined }]);
      const read = call(clipboard, 'readItemText', []);
      const gem = 'Rarity: Currency\nUncut Skill Gem\n--------\nLevel: 19';
      fake.text = gem;
      await expect(read).resolves.toBe(gem);
    },
    loadScaledMs(60_000),
  );
});
