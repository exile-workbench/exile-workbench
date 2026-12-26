// @layer budget (it builds throwaway git repos, an upstream and a superproject, and runs vendor-update on them). Review W2: a patch that fails on the new upstream head stops the update with exit 1 naming it and no commit; a parser-only upstream move is reported, never "nothing moved".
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

const SCRIPT = fileURLToPath(new URL('vendor-update.mjs', import.meta.url));

describe('vendor-update on fixture repos', () => {
  const folders = tempFolders('ew-vendor-update-');
  afterEach(folders.removeAll);

  // ee2 upstream at A on `dev` with the files vendor-update reads, a superproject pinning A with one patch on chip.vue.
  const workspace = () => {
    const dir = folders.make();
    const ee2 = join(dir, 'ee2');
    makeFakeVendor(ee2, {
      'renderer/public/data/en/stats.ndjson':
        '{"ref":"a","trade":{"ids":{"explicit":["explicit.stat_1"]}}}\n',
      'renderer/public/data/en/items.ndjson': '{"name":"A","refName":"A","namespace":"ITEM"}\n',
      'renderer/src/parser/meta.ts': 'header\nmeta\n',
      'src/chip.vue': 'header\nstock chip\n',
    });
    runGit(ee2, ['branch', '-M', 'dev']);
    const root = join(dir, 'root');
    makeFakeSuperproject(root, {
      vendors: { ee2 },
      files: {
        'patches/ee2/0001-chip.patch': linePatch('src/chip.vue', {
          from: 'stock chip',
          to: 'ew chip',
        }),
      },
    });
    return { root, ee2 };
  };

  // Only real repos show that vendor-update fetches the new head, reads its diff and stops at a patch git refuses.
  it(
    'an upstream that moved the parser and breaks a patch: the parser change named, not as no data update, exit 1 with the patch named, the superproject keeps its commit',
    async () => {
      const { root, ee2 } = workspace();
      const head = runGit(root, ['rev-parse', 'HEAD']);
      makeFakeVendor(ee2, {
        'src/chip.vue': 'header\nupstream chip\n',
        'renderer/src/parser/meta.ts': 'header\nmeta moved\n',
      });

      const run = await runScript(SCRIPT, ['ee2', '--root', root]);

      expect(run.stdout).toContain(
        'vendor-update: game data under renderer/public/data/en unchanged; 1 parser/data files changed elsewhere: renderer/src/parser/meta.ts',
      );
      expect(run.stdout).not.toContain('no data update yet');
      expect(run.code).toBe(1);
      expect(run.stderr).toContain('patches/ee2/0001-chip.patch does not apply');
      expect(run.stderr).toContain('vendor-update: failed: vendor-sync exited 1');
      expect(runGit(root, ['rev-parse', 'HEAD'])).toBe(head);
    },
    loadScaledMs(120_000),
  );
});
