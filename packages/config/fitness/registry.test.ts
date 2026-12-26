// @layer module. R20, TS-MOD-12: every module folder under apps/daemon/src/modules/ is imported by modules.ts, read from dependency-cruiser's graph of those files in the repo and in planted trees.
import { describe, expect, it } from 'vitest';
import {
  REGISTRY,
  cruiseModules,
  moduleEntries,
  repoRoot,
  sources,
  tree,
  unregisteredFiles,
} from './cruise.ts';

describe('fitness: every module folder is in modules.ts', () => {
  it(
    'the repo has no module folder that modules.ts misses, every module index.ts cruised',
    { timeout: 60_000 },
    async () => {
      const repo = await cruiseModules(repoRoot());
      const entries = moduleEntries(repoRoot());

      // An uncruised modules.ts or index.ts would leave unregisteredFiles nothing to name.
      expect(entries.length).toBeGreaterThan(1);
      expect(sources(repo)).toEqual(expect.arrayContaining([...entries]));
      expect(unregisteredFiles(repo), `module folders missing from ${REGISTRY}`).toEqual([]);
    },
  );

  // A dependency-cruiser run over a planted tree: past the 5 s default under gate load. A hang guard.
  it(
    'a planted folder modules.ts misses is named, its registered sibling is not',
    { timeout: 30_000 },
    async () => {
      const planted = await cruiseModules(tree('unregistered'));

      expect(sources(planted)).toContain('apps/daemon/src/modules/status/index.ts');
      expect(unregisteredFiles(planted)).toEqual(['apps/daemon/src/modules/rogue/index.ts']);
    },
  );

  // A dependency-cruiser run over a planted tree: past the 5 s default under gate load. A hang guard.
  it(
    'a tree whose modules are all registered passes, every module file cruised',
    { timeout: 30_000 },
    async () => {
      const clean = await cruiseModules(tree('clean'));

      expect(sources(clean)).toEqual(
        expect.arrayContaining([
          'apps/daemon/src/modules/status/index.ts',
          'apps/daemon/src/modules/status/label.ts',
        ]),
      );
      expect(unregisteredFiles(clean)).toEqual([]);
    },
  );
});
