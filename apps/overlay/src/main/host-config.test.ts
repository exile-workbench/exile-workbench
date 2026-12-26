// @layer unit. S6 R12: buildHostConfig fills EE2's members with EE2's defaults, drops APT-only members and fills PoE2's paths.
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildHostConfig,
  copyModsKey,
  EW_PROFILE,
  fixProfile,
  hostAttach,
  staticRoot,
} from './host-config.ts';

const DIRS = { documents: 'C:\\Users\\someone\\Documents' } as const;

describe('buildHostConfig', () => {
  it('with gameConfig and clientLog null fills the PoE2 paths', () => {
    const cfg = buildHostConfig({ gameConfig: null, clientLog: null }, DIRS);
    expect(cfg.gameConfig).toBe(
      join(DIRS.documents, 'My Games', 'Path of Exile 2', 'poe2_production_Config.ini'),
    );
    expect(cfg.clientLog).toBe(
      'C:\\Program Files (x86)\\Grinding Gear Games\\Path of Exile 2\\logs\\Client.txt',
    );
  });

  it('keeps the paths and members main sends', () => {
    const cfg = buildHostConfig(
      {
        gameConfig: 'D:\\x.ini',
        clientLog: 'D:\\Client.txt',
        overlayKey: 'Ctrl + D',
        logKeys: true,
      },
      DIRS,
    );
    expect(cfg).toMatchObject({
      gameConfig: 'D:\\x.ini',
      clientLog: 'D:\\Client.txt',
      overlayKey: 'Ctrl + D',
      logKeys: true,
    });
  });

  it("fills EE2's members with EE2's defaults and drops APT-only members", () => {
    const cfg = buildHostConfig({ aptOnly: 1, shortcuts: [{ shortcut: 'Ctrl + D' }, 3] }, DIRS);
    expect(cfg).not.toHaveProperty('aptOnly');
    expect(cfg.shortcuts).toEqual([{ shortcut: 'Ctrl + D' }]);
    expect(cfg).toMatchObject({
      readClientLog: false,
      libraryAlpha: false,
      libraryOutputPath: null,
      initialDelay: 48,
      hideOverlayOnBlur: false,
      windowTitle: 'Path of Exile 2',
    });
  });
});

describe('the window title the host attaches to', () => {
  afterEach(() => {
    fixProfile('poe2');
  });

  it('under poe2 the full title of the game window seen at start replaces the default, absent or default setting alike', () => {
    const seen = 'Path of Exile 2 (1.0.0)';

    expect(buildHostConfig({}, DIRS, seen).windowTitle).toBe(seen);
    expect(buildHostConfig({ windowTitle: 'Path of Exile 2' }, DIRS, seen).windowTitle).toBe(seen);
  });

  it("the user's own windowTitle setting wins over the title seen at start", () => {
    const own = { windowTitle: 'My PoE2 window' } as const;

    expect(buildHostConfig(own, DIRS, 'Path of Exile 2 (1.0.0)').windowTitle).toBe(
      'My PoE2 window',
    );
  });

  it('no window seen, or the plain title seen, keeps the default exactly as before', () => {
    expect(buildHostConfig({}, DIRS).windowTitle).toBe('Path of Exile 2');
    expect(buildHostConfig({}, DIRS, null).windowTitle).toBe('Path of Exile 2');
    expect(
      buildHostConfig({ windowTitle: 'Path of Exile 2' }, DIRS, 'Path of Exile 2').windowTitle,
    ).toBe('Path of Exile 2');
  });

  it("under poe1 APT's own config passes as the same object unless a suffixed PoE1 title was seen and the setting is APT's default", () => {
    const apt = { windowTitle: 'Path of Exile', overlayKey: 'Shift + Space' } as const;
    const own = { windowTitle: 'My PoE1 window' } as const;
    fixProfile('poe1');

    expect(buildHostConfig(apt, DIRS)).toBe(apt);
    expect(buildHostConfig(apt, DIRS, 'Path of Exile')).toBe(apt);
    expect(buildHostConfig(apt, DIRS, 'Path of Exile (3.28.0)')).toEqual({
      ...apt,
      windowTitle: 'Path of Exile (3.28.0)',
    });
    expect(buildHostConfig(own, DIRS, 'Path of Exile (3.28.0)')).toBe(own);
  });
});

describe('hostAttach (S24 R19b)', () => {
  it('answers the title the host attaches to, and own only for a setting other than the default', () => {
    expect([
      hostAttach({}, null),
      hostAttach({ windowTitle: 'Path of Exile 2' }, 'Path of Exile 2 (1.0.0)'),
      hostAttach({ windowTitle: 'My PoE2 window' }, 'Path of Exile 2 (1.0.0)'),
    ]).toEqual([
      { title: 'Path of Exile 2', own: false },
      { title: 'Path of Exile 2 (1.0.0)', own: false },
      { title: 'My PoE2 window', own: true },
    ]);
  });
});

describe('copyModsKey', () => {
  it('holds the configured key under PoE2 and forces Ctrl under PoE1', () => {
    expect(copyModsKey({ configured: 'Alt', profile: 'poe2' })).toBe('Alt');
    expect(copyModsKey({ configured: 'Alt', profile: 'poe1' })).toBe('Ctrl');
  });

  it('runs under the PoE2 profile, the only one in M1', () => {
    expect(copyModsKey({ configured: 'Alt', profile: EW_PROFILE })).toBe('Alt');
  });
});

describe('staticRoot', () => {
  it("serves EE2's renderer build from main/dist/poe2", () => {
    expect(staticRoot(join('main', 'dist'))).toBe(join('main', 'dist', 'poe2'));
  });
});
