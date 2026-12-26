// @layer budget (each case builds throwaway git repos and runs vendor-sync on them: over the module cap by the git processes).
// S6 R1: vendor-sync moves a vendor pin, stages it and names each patch that fails on the new commit (exit 0/1/2), on throwaway repos.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  linePatch,
  makeFakeSuperproject,
  makeFakeVendor,
  runGit,
  runScript,
  tempFolders,
} from '../apps/overlay/build/fake-vendor.ts';
import { loadScaledMs } from '../packages/config/testing/index.ts';

const SCRIPT = fileURLToPath(new URL('vendor-sync.mjs', import.meta.url));
const run = async (args: readonly string[]) => runScript(SCRIPT, args);

describe('vendor-sync', () => {
  const folders = tempFolders('ew-vendor-sync-');
  afterEach(folders.removeAll);

  // ee2 at pin A with three patches: 0001 and 0002 stack on panel.vue, 0003 edits chip.vue.
  // Commit B keeps panel.vue and rewrites chip.vue (0003 breaks), commit C, a branch off A, only adds a file.
  const workspace = () => {
    const dir = folders.make();
    const ee2 = join(dir, 'ee2');
    const pinA = makeFakeVendor(ee2, {
      'src/panel.vue': 'header\nstock panel\n',
      'src/chip.vue': 'header\nstock chip\n',
    });
    const root = join(dir, 'root');
    makeFakeSuperproject(root, {
      vendors: { ee2 },
      files: {
        'patches/ee2/0001-panel.patch': linePatch('src/panel.vue', {
          from: 'stock panel',
          to: 'ew panel',
        }),
        'patches/ee2/0002-panel-more.patch': linePatch('src/panel.vue', {
          from: 'ew panel',
          to: 'ew panel 2',
        }),
        'patches/ee2/0003-chip.patch': linePatch('src/chip.vue', {
          from: 'stock chip',
          to: 'ew chip',
        }),
      },
    });
    const pinB = makeFakeVendor(ee2, { 'src/chip.vue': 'header\nupstream chip\n' });
    runGit(ee2, ['checkout', '-q', '-b', 'side', pinA]);
    const pinC = makeFakeVendor(ee2, { 'src/extra.ts': 'extra\n' });
    runGit(join(root, 'vendor/ee2'), ['fetch', '-q', 'origin']);
    return { root, pinA, pinB, pinC };
  };

  it(
    'moves the pin, stages it and names only the patch that fails on the new commit, exit 1',
    async () => {
      const { root, pinB } = workspace();

      const result = await run(['ee2', pinB, '--root', root]);

      expect(result.code).toBe(1);
      expect(result.stderr).toContain(`patches/ee2/0003-chip.patch does not apply on ${pinB}`);
      expect(result.stderr).not.toContain('0001-panel');
      expect(result.stderr).not.toContain('0002-panel-more');
      expect(runGit(join(root, 'vendor/ee2'), ['rev-parse', 'HEAD'])).toBe(pinB);
      expect(runGit(root, ['ls-files', '-s', 'vendor/ee2'])).toContain(pinB);
      expect(runGit(join(root, 'vendor/ee2'), ['status', '--porcelain'])).toBe('');
      expect(runGit(join(root, 'vendor/ee2'), ['worktree', 'list']).split('\n')).toHaveLength(1);
      // workspace() alone runs about 20 git processes: a hang guard, not a speed check.
    },
    loadScaledMs(120_000),
  );

  it(
    'a commit every patch applies on exits 0',
    async () => {
      const { root, pinC } = workspace();

      const result = await run(['ee2', pinC, '--root', root]);

      expect(result.stderr).toBe('');
      expect(result.code).toBe(0);
      expect(runGit(join(root, 'vendor/ee2'), ['rev-parse', 'HEAD'])).toBe(pinC);
      // workspace() alone runs about 20 git processes: a hang guard, not a speed check.
    },
    loadScaledMs(120_000),
  );

  it(
    'an unknown commit or a wrong argument count exits 2 and leaves the pin',
    async () => {
      const { root, pinA } = workspace();

      const unknown = await run([
        'ee2',
        'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
        '--root',
        root,
      ]);
      const usage = await run(['ee2', '--root', root]);

      expect(unknown.code).toBe(2);
      expect(unknown.stderr).toContain('vendor-sync: did not run');
      expect(usage.code).toBe(2);
      expect(runGit(join(root, 'vendor/ee2'), ['rev-parse', 'HEAD'])).toBe(pinA);
      // workspace() alone runs about 20 git processes: a hang guard, not a speed check.
    },
    loadScaledMs(120_000),
  );
});
