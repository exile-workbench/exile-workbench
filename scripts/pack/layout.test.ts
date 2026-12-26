// @layer module. S38 R3, R5, AC1, AC2, AC4's stage: the pack id never collides with a data folder, the names the rule holds are the ones the daemon and the overlay use, and the stage copies only what ships, with the two generated manifests.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseFlags } from '../../apps/daemon/src/start/flags.ts';
import { DATA_FOLDER, USER_DATA_FOLDER } from '../../apps/overlay/src/main/folders.ts';
import { INSTALL_MARKER } from '../../packages/contracts/src/daemon-place.ts';
import {
  filesUnder,
  groups,
  KEPT_FOLDERS,
  PACK_ID,
  packIdProblem,
  stage,
  topLevelAllowed,
} from './layout.mjs';
import { plantedFolders } from './planted.testing.ts';

describe('the pack id', () => {
  it('is safe, and an id that is, holds or sits in a data folder name is refused in any case', () => {
    expect(packIdProblem(PACK_ID)).toBeNull();
    for (const id of [
      'ExileWorkbench',
      'exileworkbench',
      'ExileWorkbench-overlay',
      'ExileWorkbenchApp',
      'Exile',
    ]) {
      expect(packIdProblem(id), id).toContain('an uninstall deletes');
    }
  });

  it("holds the daemon's own default data folder and the overlay's two", () => {
    const flags = parseFlags({
      argv: [],
      localAppData: 'C:\\Local',
      repoRoot: null,
      fs: { identity: () => null, realPath: (path) => path },
    });
    expect(flags).toMatchObject({ ok: true, value: { dataDir: `C:\\Local\\${DATA_FOLDER}` } });
    expect(KEPT_FOLDERS).toEqual([DATA_FOLDER, USER_DATA_FOLDER]);
  });
});

describe('the stage', () => {
  const plant = plantedFolders();

  it('copies what each group keeps, leaves maps, typings, build records and other platforms out, and writes both manifests', () => {
    const root = plant({
      '.build/bin/electron/exile-workbench.exe': 'exe',
      '.build/bin/electron/.ew-brand.json': '{}',
      '.build/bin/electron/resources/default_app.asar': 'x',
      '.build/vendor/apt/main/dist/main.js': 'main',
      '.build/vendor/apt/main/dist/poe2/assets/index.js.map': '{}',
      '.build/vendor/apt/main/dist/build-inputs.json': '{}',
      'apps/daemon/dist/build-inputs.json': '{}',
      'apps/daemon/dist/daemon.mjs': 'daemon',
      'apps/daemon/dist/node_modules/better-sqlite3/prebuilds/win32-x64.node': 'win',
      'apps/daemon/dist/node_modules/better-sqlite3/prebuilds/linux-x64.node': 'linux',
      'apps/daemon/dist/node_modules/@duckdb/node-api/lib/index.d.ts': 'types',
      '.build/bin/exile-workbench-daemon.exe': 'node',
      '.build/bin/exile-workbench-daemon.json': '{}',
      'tools/node/node.sha256': 'a',
      '.build/brand/icon.ico': 'ico',
      'apps/overlay/node_modules/uiohook-napi/package.json': '{}',
      'apps/overlay/node_modules/uiohook-napi/src/lib/addon.c': 'c',
      'apps/overlay/node_modules/uiohook-napi/prebuilds/win32-x64/uiohook-napi.node': 'win',
      'apps/overlay/node_modules/uiohook-napi/prebuilds/linux-x64/uiohook-napi.node': 'linux',
      'apps/overlay/node_modules/electron-overlay-window/package.json': '{}',
      'apps/overlay/node_modules/koffi/index.cjs': 'load',
      'apps/overlay/node_modules/koffi/cnoke.cjs': 'build',
      'apps/overlay/node_modules/koffi/LICENSE.txt': 'MIT',
      'apps/overlay/node_modules/koffi/src/koffi/index.cjs': 'load',
      'apps/overlay/node_modules/koffi/src/koffi/src/static.cjs': 'static',
      'apps/overlay/node_modules/koffi/src/koffi/src/call.cc': 'c',
      'apps/overlay/node_modules/@koromix/koffi-win32-x64/index.js': 'load',
      'apps/overlay/node_modules/@koromix/koffi-win32-x64/win32_x64/koffi.node': 'win',
      'apps/overlay/node_modules/node-gyp-build/index.js': 'load',
      'apps/overlay/node_modules/throttle-debounce/package.json': '{}',
      'apps/overlay/node_modules/throttle-debounce/cjs/index.js': 'main',
    });
    const out = join(root, 'stage');

    stage({ root, out, version: '0.1.0', revision: 'a'.repeat(40), packId: PACK_ID }, groups(root));

    const files = filesUnder(out);
    expect(files).toEqual([
      'bin/exile-workbench-daemon.exe',
      'bin/exile-workbench-daemon.json',
      'bin/node.sha256',
      'daemon/daemon.mjs',
      'daemon/node_modules/better-sqlite3/prebuilds/win32-x64.node',
      'ew-install.json',
      'exile-workbench.exe',
      'icon.ico',
      'resources/app/dist/main.js',
      'resources/app/node_modules/@koromix/koffi-win32-x64/index.js',
      'resources/app/node_modules/@koromix/koffi-win32-x64/win32_x64/koffi.node',
      'resources/app/node_modules/electron-overlay-window/package.json',
      'resources/app/node_modules/koffi/LICENSE.txt',
      'resources/app/node_modules/koffi/index.cjs',
      'resources/app/node_modules/koffi/src/koffi/index.cjs',
      'resources/app/node_modules/koffi/src/koffi/src/static.cjs',
      'resources/app/node_modules/node-gyp-build/index.js',
      'resources/app/node_modules/throttle-debounce/cjs/index.js',
      'resources/app/node_modules/throttle-debounce/package.json',
      'resources/app/node_modules/uiohook-napi/package.json',
      'resources/app/node_modules/uiohook-napi/prebuilds/win32-x64/uiohook-napi.node',
      'resources/app/package.json',
    ]);
    expect(files.filter((file) => !topLevelAllowed(file))).toEqual([]);
    const manifest = readFileSync(join(out, 'resources', 'app', 'package.json'), 'utf8');
    expect(manifest).toContain('"version": "0.1.0"');
    expect(manifest).toContain('"main": "dist/boot.js"');
    const marker = readFileSync(join(out, INSTALL_MARKER), 'utf8');
    expect(marker).toContain(`"packId": "${PACK_ID}"`);
    expect(marker).toContain(`"revision": "${'a'.repeat(40)}"`);
  });

  it('a part that was not built is refused by name', () => {
    const root = plant({ 'package.json': '{}' });
    const missing = { group: 'daemon', from: join(root, 'apps', 'daemon', 'dist'), to: 'daemon' };
    expect(() => {
      stage({ root, out: join(root, 'stage'), version: '0.1.0', revision: 'a' }, [missing]);
    }).toThrow(/^daemon: .*dist is missing, was it built\?$/u);
  });
});
