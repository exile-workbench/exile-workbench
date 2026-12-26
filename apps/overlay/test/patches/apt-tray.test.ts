// @layer module. S6 R10: the patched APT AppTray names the tray "Exile Workbench v<overlay version>" in its tooltip and menu title, never APT's name or Electron's version, and loads its icon from main/dist; real AppTray.ts, Electron faked.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { trayTitle } from '../../src/main/tray-title.ts';
import { bundleWith } from '../harness/bundle-ee2-module.ts';
import { applyPatches } from '../harness/patched-tree.ts';
import { loadScaledMs } from '@exile-workbench/config/testing';

const repo = fileURLToPath(new URL('../../../../', import.meta.url));
const TRAY_TITLE_IMPORT = '../../../../../apps/overlay/src/main/tray-title';
const VERSION = '9.8.7';

// Records what AppTray hands Electron; app.getVersion answers Electron's own version, as an unpackaged run does. It sets
// STATIC as build-overlay.mjs defines it ('.'): this file runs in its own worker, so no other test sees it.
const FAKE_ELECTRON = `
process.env.STATIC = '.';
const seen = { images: [], tooltips: [], menus: [] };
globalThis.ewTraySeen = seen;
module.exports = {
  app: { getVersion: () => '42.11.18', quit() {}, getPath: () => '' },
  nativeImage: { createFromPath: (p) => { seen.images.push(p); return { resize() { return this; } }; } },
  Tray: class { setToolTip (t) { seen.tooltips.push(t); } setContextMenu (m) { seen.menus.push(m); } },
  Menu: { buildFromTemplate: (template) => template },
  shell: {}, dialog: {},
};`;

const SeenSchema = z.object({
  images: z.array(z.string()),
  tooltips: z.array(z.string()),
  menus: z.array(z.array(z.looseObject({}))),
});

describe('apt 0001 tray', () => {
  let tree = '';
  let seen: z.infer<typeof SeenSchema>;
  let bundleDir = '';
  beforeAll(async () => {
    tree = await applyPatches('apt', ['0001-mount-ew-main.patch']);
    const fakes = join(tree, '.ew-fakes');
    mkdirSync(fakes);
    writeFileSync(join(fakes, 'electron.cjs'), FAKE_ELECTRON);
    const loaded = await bundleWith(tree, join('main', 'src', 'AppTray.ts'), {
      aliases: {
        electron: join(fakes, 'electron.cjs'),
        [TRAY_TITLE_IMPORT]: join(repo, 'apps', 'overlay', 'src', 'main', 'tray-title.ts'),
      },
      // A version no fallback has, defined as build-overlay.mjs does: only the define can show it.
      defines: { EW_OVERLAY_VERSION: JSON.stringify(VERSION) },
    });
    bundleDir = join(tree, '.ew-bundle');
    const AppTray = loaded['AppTray'];
    if (typeof AppTray !== 'function') {
      throw new Error('the patched AppTray.ts exports no AppTray class');
    }
    Reflect.construct(AppTray, [{ onEventAnyClient: () => undefined }]);
    // The fake is bundled inline: its record is reached through the global it sets.
    seen = SeenSchema.parse(Reflect.get(globalThis, 'ewTraySeen'));
  }, loadScaledMs(120_000));
  afterAll(() => {
    rmSync(tree, { recursive: true, force: true });
  });

  it("the tooltip and the menu's first, disabled item are ours, with the defined version", () => {
    const title = `Exile Workbench v${VERSION}`;
    expect(seen.tooltips).toEqual([title]);
    expect(seen.menus).toHaveLength(1);
    expect(seen.menus[0]?.slice(0, 2)).toEqual([
      { label: title, enabled: false },
      { type: 'separator' },
    ]);
    expect(JSON.stringify(seen)).not.toContain('Awakened');
    expect(JSON.stringify(seen)).not.toContain('42.11.18');
  });

  it('unbundled, without the define, the title falls back to 0.0.0', () => {
    expect(trayTitle()).toBe('Exile Workbench v0.0.0');
  });

  it("the icon is read beside the bundle (STATIC '.'), where build-overlay.mjs copies it", () => {
    // AppTray picks the .ico on Windows, the .png elsewhere.
    const icon = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
    expect(seen.images).toEqual([join(bundleDir, icon)]);
  });

  it('the import resolves, from the built copy at .build/vendor/apt/main/src, to tray-title.ts', () => {
    const tray = readFileSync(join(tree, 'main', 'src', 'AppTray.ts'), 'utf8');
    const from = /import \{ trayTitle \} from '([^']+)'/u.exec(tray)?.[1] ?? '';
    expect(from).toBe(TRAY_TITLE_IMPORT);
    const target = resolve(repo, '.build', 'vendor', 'apt', 'main', 'src', `${from}.ts`);
    expect(target).toBe(join(repo, 'apps', 'overlay', 'src', 'main', 'tray-title.ts'));
    expect(existsSync(target)).toBe(true);
  });
});
