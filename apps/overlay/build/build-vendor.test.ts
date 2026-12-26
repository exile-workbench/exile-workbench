// @layer budget (clones throwaway superprojects with submodules and runs build-vendor on them through git: over the module cap by the git processes).
// S6 R1, AC1: the patched vendor trees are built from the pins on a fresh clone, every patch applied in name order, the submodules left clean, a broken patch named, all on throwaway repos.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  linePatch as patch,
  makeFakeSuperproject,
  makeFakeVendor,
  runGit,
  runScript,
  tempFolders,
} from './fake-vendor.ts';
import { loadScaledMs } from '@exile-workbench/config/testing';

const SCRIPT = fileURLToPath(new URL('build-vendor.mjs', import.meta.url));
const run = async (args: readonly string[]) => runScript(SCRIPT, args);

describe('build-vendor', () => {
  const folders = tempFolders('ew-build-vendor-');
  const folder = folders.make;
  afterEach(folders.removeAll);

  it(
    'a fresh clone gets both trees at the pins with every patch applied and a clean submodule, and a planted broken hunk exits 1 naming its patch',
    async () => {
      const dir = folder();
      const apt = join(dir, 'apt');
      const ee2 = join(dir, 'ee2');
      const aptPin = makeFakeVendor(apt, { 'main/main.ts': 'header\nstock main\n' });
      const ee2Pin = makeFakeVendor(ee2, { 'src/item.vue': 'header\nstock item\n' });
      makeFakeSuperproject(join(dir, 'origin'), {
        vendors: { apt, ee2 },
        files: {
          'patches/apt/0001-mount.patch': patch('main/main.ts', {
            from: 'stock main',
            to: 'mounted main',
          }),
          // 0002 edits the line 0001 wrote: it applies only after 0001, so name order is proven.
          'patches/ee2/0001-panel.patch': patch('src/item.vue', {
            from: 'stock item',
            to: 'panel item',
          }),
          'patches/ee2/0002-chip.patch': patch('src/item.vue', {
            from: 'panel item',
            to: 'chip item',
          }),
        },
      });
      // Upstream moves on after the pin: the build must take the pin, never the branch head.
      makeFakeVendor(ee2, { 'src/item.vue': 'header\nupstream later\n', 'src/new.ts': 'later\n' });
      runGit(dir, ['clone', '-q', '--recurse-submodules', join(dir, 'origin'), 'clone']);
      const clone = join(dir, 'clone');

      const built = await run(['--root', clone]);

      expect(built.stderr).toBe('');
      expect(built.code).toBe(0);
      expect(readFileSync(join(clone, '.build/vendor/ee2/src/item.vue'), 'utf8')).toBe(
        'header\nchip item\n',
      );
      expect(readFileSync(join(clone, '.build/vendor/apt/main/main.ts'), 'utf8')).toBe(
        'header\nmounted main\n',
      );
      expect(existsSync(join(clone, '.build/vendor/ee2/src/new.ts'))).toBe(false);
      expect(runGit(join(clone, 'vendor/ee2'), ['rev-parse', 'HEAD'])).toBe(ee2Pin);
      expect(runGit(join(clone, 'vendor/apt'), ['rev-parse', 'HEAD'])).toBe(aptPin);
      expect(runGit(join(clone, 'vendor/ee2'), ['status', '--porcelain'])).toBe('');
      expect(runGit(join(clone, 'vendor/apt'), ['status', '--porcelain'])).toBe('');

      writeFileSync(
        join(clone, 'patches/ee2/0003-broken.patch'),
        patch('src/item.vue', { from: 'no such line', to: 'never' }),
      );

      const broken = await run(['--root', clone]);

      expect(broken.code).toBe(1);
      expect(broken.stderr).toContain('patches/ee2/0003-broken.patch does not apply');
      expect(broken.stderr).not.toContain('0001-panel');
      expect(broken.stderr).not.toContain('0002-chip');
      expect(runGit(join(clone, 'vendor/ee2'), ['status', '--porcelain'])).toBe('');
      // Over 20 git processes, then two build-vendor runs with their own: a hang guard, not a speed check.
    },
    loadScaledMs(120_000),
  );

  it(
    'a root that is no git checkout exits 2 as did not run',
    async () => {
      const result = await run(['--root', folder()]);

      expect(result.code).toBe(2);
      expect(result.stderr).toContain('build-vendor: did not run');
      // A spawned node script and its git probe: past the 5 s default under gate load. A hang guard.
    },
    loadScaledMs(30_000),
  );
});
