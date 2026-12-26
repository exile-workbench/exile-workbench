// @layer module. S6 R21, AC19: gen-poe2-tiers writes what its --check accepts, names a file that differs from a rebuild (exit 1) and does not run without a committed file or the pinned trees (exit 2).
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { runScript, tempFolders } from '../apps/overlay/build/fake-vendor.ts';
import { loadScaledMs } from '../packages/config/testing/index.ts';

const SCRIPT = fileURLToPath(new URL('gen-poe2-tiers.mjs', import.meta.url));
const EDITED = 'packages/game-data/test/fixtures/tiers/edited';
const run = async (args: readonly string[]) => runScript(SCRIPT, args);

describe('gen-poe2-tiers', () => {
  const folders = tempFolders('ew-gen-poe2-tiers-');
  afterEach(folders.removeAll);

  it(
    'writes both files from the pinned trees and --check on them exits 0',
    async () => {
      const out = folders.make();
      const written = await run(['--out', out]);
      expect(written.code).toBe(0);
      expect(written.stdout).toContain(join(out, 'mod-tiers.json'));
      expect(written.stdout).toContain(join(out, 'bases.json'));
      const checked = await run(['--check', '--out', out]);
      expect(checked.code).toBe(0);
    },
    loadScaledMs(120_000),
  );

  it(
    '--check names each file that differs from a rebuild and exits 1',
    async () => {
      const checked = await run(['--check', '--out', EDITED]);
      expect(checked.code).toBe(1);
      expect(checked.stderr).toContain(
        `${join('edited', 'mod-tiers.json')} differs from a rebuild`,
      );
      expect(checked.stderr).toContain(`${join('edited', 'bases.json')} differs from a rebuild`);
    },
    loadScaledMs(120_000),
  );

  it(
    'a committed file missing or a root without the pinned trees does not run (exit 2)',
    async () => {
      const empty = folders.make();
      const noFile = await run(['--check', '--out', empty]);
      expect(noFile.code).toBe(2);
      expect(noFile.stderr).toContain('did not run');
      const noTrees = await run(['--check', '--root', empty]);
      expect(noTrees.code).toBe(2);
      expect(noTrees.stderr).toContain('is no checkout');
    },
    loadScaledMs(120_000),
  );
});
