// @layer module. S16 R11, AC14, S24 R10, AC16: APT's AppTray patched with 0001 and 0006 holds, right after its title and separator, Configure Exile Workbench..., Open Hub and the switch line trayActions().switchLabel() names, whose clicks call trayActions(); the patch changes at most 30 lines and stands in the patch set. Real AppTray.ts, Electron and the actions faked.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { bundleWith } from '../harness/bundle-ee2-module.ts';
import { applyPatches, patchNames } from '../harness/patched-tree.ts';
import { loadScaledMs } from '@exile-workbench/config/testing';

const repo = fileURLToPath(new URL('../../../../', import.meta.url));
const PATCH = '0006-tray-launcher.patch';
const MAX_CHANGED = 30;
const TRAY_TITLE_IMPORT = '../../../../../apps/overlay/src/main/tray-title';
const TRAY_ACTIONS_IMPORT = '../../../../../apps/overlay/src/main/launcher/tray-actions';

// Records the menus AppTray builds; the bundle reaches the record through the global it sets.
const FAKE_ELECTRON = `
process.env.STATIC = '.';
const seen = { menus: [], clicks: [] };
globalThis.ewTrayLauncherSeen = seen;
module.exports = {
  app: { getVersion: () => '42.11.18', quit() {}, getPath: () => '' },
  nativeImage: { createFromPath: () => ({ resize() { return this; } }) },
  Tray: class { setToolTip () {} setContextMenu (m) { seen.menus.push(m); } },
  Menu: { buildFromTemplate: (template) => template },
  shell: {}, dialog: {},
};`;

// The actions module the patch imports, recording each call.
const FAKE_ACTIONS = `
const record = (name) => () => { globalThis.ewTrayLauncherSeen.clicks.push(name); };
const held = { signIns: [], rebuild: () => undefined };
globalThis.ewTrayLauncherSignIns = (items) => { held.signIns = items; held.rebuild(); };
module.exports = {
  traySignIns: () => held.signIns,
  setTrayRebuild: (rebuild) => { held.rebuild = rebuild; },
  trayActions: () => ({
    configure: record('configure'),
    openHub: record('openHub'),
    switchGame: record('switchGame'),
    switchLabel: () => 'Switch to PoE2',
  }),
};`;

const ItemSchema = z.looseObject({
  label: z.string().optional(),
  type: z.string().optional(),
  click: z.custom<() => void>((value) => typeof value === 'function').optional(),
});
const SeenSchema = z.object({ menus: z.array(z.array(ItemSchema)), clicks: z.array(z.string()) });

/** Added plus removed lines inside the hunks, as the patch budget counts them. */
const changedLines = (text: string): number => {
  const state = { inHunk: false, changed: 0 };
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) {
      state.inHunk = false;
    } else if (line.startsWith('@@')) {
      state.inHunk = true;
    } else if (state.inHunk && (line.startsWith('+') || line.startsWith('-'))) {
      state.changed += 1;
    }
  }
  return state.changed;
};

describe('apt tray launcher patch', () => {
  const trees: string[] = [];
  let menu: z.infer<typeof ItemSchema>[] = [];
  const clicks = (): readonly string[] =>
    SeenSchema.parse(Reflect.get(globalThis, 'ewTrayLauncherSeen')).clicks;

  beforeAll(async () => {
    const tree = await applyPatches('apt', ['0001-mount-ew-main.patch', PATCH]);
    trees.push(tree);
    const fakes = join(tree, '.ew-fakes');
    mkdirSync(fakes);
    writeFileSync(join(fakes, 'electron.cjs'), FAKE_ELECTRON);
    writeFileSync(join(fakes, 'tray-actions.cjs'), FAKE_ACTIONS);
    const loaded = await bundleWith(tree, join('main', 'src', 'AppTray.ts'), {
      aliases: {
        electron: join(fakes, 'electron.cjs'),
        [TRAY_TITLE_IMPORT]: join(repo, 'apps', 'overlay', 'src', 'main', 'tray-title.ts'),
        [TRAY_ACTIONS_IMPORT]: join(fakes, 'tray-actions.cjs'),
      },
    });
    const AppTray = loaded['AppTray'];
    if (typeof AppTray !== 'function') {
      throw new Error('the patched AppTray.ts exports no AppTray class');
    }
    Reflect.construct(AppTray, [{ onEventAnyClient: () => undefined }]);
    menu = SeenSchema.parse(Reflect.get(globalThis, 'ewTrayLauncherSeen')).menus[0] ?? [];
  }, loadScaledMs(120_000));
  afterAll(() => {
    for (const tree of trees) {
      rmSync(tree, { recursive: true, force: true });
    }
  });

  it('after the title and separator the menu holds Configure Exile Workbench..., Open Hub and Switch to PoE2 whose clicks call the three actions, the patch changes at most 30 lines and stands in the budget set', () => {
    expect(menu.slice(1, 5).map((item) => item.type ?? item.label)).toEqual([
      'separator',
      'Configure Exile Workbench...',
      'Open Hub',
      'Switch to PoE2',
    ]);
    menu[2]?.click?.();
    menu[3]?.click?.();
    menu[4]?.click?.();
    expect(clicks()).toEqual(['configure', 'openHub', 'switchGame']);

    const text = readFileSync(join(repo, 'patches', 'apt', PATCH), 'utf8');
    expect(changedLines(text)).toBeGreaterThan(0);
    expect(changedLines(text)).toBeLessThanOrEqual(MAX_CHANGED);
    expect(patchNames('apt')).toContain(PATCH);
  });

  it('S48 R40: a new sign-in list builds the menu again with one item per identity after Open Hub, each click its own', () => {
    const setItems: unknown = Reflect.get(globalThis, 'ewTrayLauncherSignIns');
    if (typeof setItems !== 'function') {
      throw new Error('the fake actions set no sign-in hook');
    }
    const clicked: string[] = [];
    const items = ['second', 'third'].map((name) => ({
      label: `Sign in: ${name}`,
      click: () => clicked.push(name),
    }));
    Reflect.apply(setItems, undefined, [items]);
    const menus = SeenSchema.parse(Reflect.get(globalThis, 'ewTrayLauncherSeen')).menus;
    const rebuilt = menus.at(-1) ?? [];
    expect(menus.length).toBeGreaterThan(1);
    expect(rebuilt.slice(2, 6).map((item) => item.label)).toEqual([
      'Configure Exile Workbench...',
      'Open Hub',
      'Sign in: second',
      'Sign in: third',
    ]);
    rebuilt[5]?.click?.();
    expect(clicked).toEqual(['third']);
  });
});
