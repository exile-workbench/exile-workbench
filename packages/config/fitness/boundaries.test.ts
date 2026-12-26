// @layer module. dependency-cruiser with the real depcruise.cjs and the registry check fail on planted trees naming the planted file, and pass on a clean tree that was really cruised.
// eslint-disable-next-line no-restricted-imports -- the exclude test builds and removes its own temp tree
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { byCodeUnit } from './by-code-unit.ts';
import { cruise, moduleEntries, repoRoot, sources, tree, unregisteredFiles } from './cruise.ts';
import type { Cruise, Violation } from './cruise.ts';

type Verdict = {
  readonly exitCode: number | null;
  readonly violations: readonly Violation[];
  readonly modulesCruised: number;
};

const verdictOf = ({ exitCode, violations, totalCruised }: Cruise): Verdict => ({
  exitCode,
  violations,
  modulesCruised: totalCruised,
});

const check = async (cwd: string): Promise<Verdict> => verdictOf(await cruise(cwd));

describe('fitness', () => {
  it('a planted module folder outside modules.ts, a path import past index.ts, kysely in contracts and kysely in the store writer each fail naming the file', async () => {
    const [unregistered, pastIndex, kysely, writer] = await Promise.all([
      cruise(tree('unregistered')),
      check(tree('past-index')),
      check(tree('kysely-in-contracts')),
      check(tree('kysely-in-writer')),
    ]);

    expect(sources(unregistered)).toContain('apps/daemon/src/modules/rogue/index.ts');
    expect(unregisteredFiles(unregistered)).toEqual(['apps/daemon/src/modules/rogue/index.ts']);

    expect(pastIndex.exitCode).not.toBe(0);
    expect(pastIndex.violations).toEqual([
      {
        rule: 'module-only-through-index',
        from: 'apps/daemon/src/modules/a/index.ts',
        to: 'apps/daemon/src/modules/b/inner.ts',
      },
    ]);

    expect(kysely.exitCode).not.toBe(0);
    expect(kysely.violations).toEqual([
      expect.objectContaining({
        rule: 'sql-only-in-store',
        from: 'packages/contracts/src/index.ts',
      }),
    ]);

    // Kysely inside the store but outside its query folders: the store's own rule, not sql-only-in-store.
    expect(writer.exitCode).not.toBe(0);
    expect(writer.violations).toEqual([
      expect.objectContaining({
        rule: 'store-kysely-in-query-folders',
        from: 'packages/store/src/writer/writer.ts',
      }),
    ]);
  });

  it('a planted market-watch store file importing the pricing store folder and a planted market-watch module file importing a store source file each fail store-folder-own-module naming the file', async () => {
    const planted = await check(tree('store-folder-own-module'));

    expect(planted.exitCode).not.toBe(0);
    // The module's relative import also breaks no-relative-cross-package: only the rule under test is read here.
    expect(planted.violations.filter((v) => v.rule === 'store-folder-own-module')).toEqual([
      {
        rule: 'store-folder-own-module',
        from: 'apps/daemon/src/modules/market-watch/index.ts',
        to: 'packages/store/src/market-watch/runs.ts',
      },
      {
        rule: 'store-folder-own-module',
        from: 'packages/store/src/market-watch/runs.ts',
        to: 'packages/store/src/pricing/queries.ts',
      },
    ]);
  });

  it('an import of a package own dist/ fails no-dist-import, and the dist file own imports are not followed', async () => {
    const planted = await cruise(tree('dist-import'));
    const dist = planted.modules.find((m) => m.source === 'packages/contracts/dist/x.js');

    // Followed, the dist file's kysely import would add a sql-only-in-store violation here.
    expect(planted.violations).toEqual([
      {
        rule: 'no-dist-import',
        from: 'packages/contracts/src/index.ts',
        to: 'packages/contracts/dist/x.js',
      },
    ]);
    expect(dist?.resolved).toEqual([]);
  });

  it('a planted tree breaking ten more rules fails each, naming the planted edge', async () => {
    const planted = await check(tree('depcruise-rules'));
    // The relative imports across packages also break no-relative-cross-package (planted elsewhere): read the others.
    const named = planted.violations
      .filter((v) => v.rule !== 'no-relative-cross-package')
      .map((v) => `${v.rule}: ${v.from} -> ${v.to}`)
      .toSorted(byCodeUnit);

    expect(planted.exitCode).not.toBe(0);
    expect(named).toEqual([
      'auto-switch-starts-no-process: apps/overlay/src/main/game-choice/auto-switch.ts -> child_process',
      'contracts-is-a-leaf: packages/contracts/src/index.ts -> packages/trade/src/index.ts',
      'domain-packages-not-store: packages/trade/src/index.ts -> packages/store/src/index.ts',
      'module-imports-module-types-only: apps/daemon/src/modules/a/index.ts -> apps/daemon/src/modules/b/index.ts',
      'no-app-to-app: apps/overlay/src/reach.ts -> apps/daemon/src/outside.ts',
      'no-circular: apps/daemon/src/cycle-a.ts -> apps/daemon/src/cycle-b.ts',
      'not-to-unresolvable: apps/daemon/src/broken.ts -> ./missing.ts',
      'outside-only-through-index: apps/daemon/src/outside.ts -> apps/daemon/src/modules/b/inner.ts',
      'packages-not-apps: packages/trade/src/index.ts -> apps/daemon/src/outside.ts',
      'store-row-types-stay-in-store: apps/daemon/src/rows.ts -> packages/store/src/generated/db.generated.ts',
    ]);
  });

  it('a clean planted tree passes after every planted file was cruised', async () => {
    // One cruise gives both the verdict and the graph.
    const clean = await cruise(tree('clean'));
    const verdict = verdictOf(clean);

    expect(verdict).toEqual({ exitCode: 0, violations: [], modulesCruised: 6 });
    expect(sources(clean)).toEqual(
      expect.arrayContaining([
        'apps/daemon/src/modules.ts',
        'apps/daemon/src/modules/status/index.ts',
        'apps/daemon/src/modules/status/label.ts',
        'packages/contracts/src/index.ts',
        'packages/store/src/meta/status.ts',
      ]),
    );
    expect(unregisteredFiles(clean)).toEqual([]);
  });

  it('the exclude list skips .git/, native/target/, the nested private/ repo and the extension build output, and still judges .github/, native/tools/ and a folder named private elsewhere', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ew-depcruise-exclude-'));
    try {
      const files = [
        '.github/x.ts',
        'native/tools/x.ts',
        '.git/x.ts',
        'native/target/x.ts',
        'private/x.ts',
        'apps/private/x.ts',
        'apps/browser-ext/.output/chrome-mv3/background.js',
        'apps/browser-ext/.wxt/types/x.ts',
      ];
      for (const file of files) {
        mkdirSync(join(root, dirname(file)), { recursive: true });
        writeFileSync(join(root, file), 'export const x = 1;\n');
      }
      writeFileSync(
        join(root, 'tsconfig.json'),
        JSON.stringify({ compilerOptions: { allowJs: false }, include: ['**/*.ts'] }),
      );

      const cruised = sources(await cruise(root));

      expect(cruised.toSorted(byCodeUnit)).toEqual([
        '.github/x.ts',
        'apps/private/x.ts',
        'native/tools/x.ts',
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // The test cruises the whole repo: past the 5 s default under gate load.
  it(
    'the repo passes the rules, modules.ts and every module index.ts cruised and the planted trees left out',
    { timeout: 60_000 },
    async () => {
      const repo = await cruise(repoRoot());
      const entries = moduleEntries(repoRoot());

      expect(repo.violations).toEqual([]);
      expect(repo.exitCode).toBe(0);
      // modules.ts plus at least one module folder: an empty list would make the next line vacuous.
      expect(entries.length).toBeGreaterThan(1);
      expect(sources(repo)).toEqual(expect.arrayContaining([...entries]));
      expect(sources(repo)).toContain('packages/config/depcruise.cjs');
      expect(
        sources(repo).filter((s) => s.startsWith('packages/config/fitness/fixtures/')),
      ).toEqual([]);
    },
  );
});
