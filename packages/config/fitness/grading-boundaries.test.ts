// @layer module. S18 R28, AC27: dependency-cruiser with the real depcruise.cjs keeps DuckDB in the store's duckdb folder, the grading store code in the grading child, and network modules out of the grading folders.
import { describe, expect, it } from 'vitest';
import { cruise, repoRoot, tree } from './cruise.ts';

const RULES = [
  'duckdb-only-in-store-duckdb',
  'grading-store-only-in-grading-worker',
  'grading-no-network',
] as const;

const isGradingRule = (rule: string): boolean => RULES.some((name) => name === rule);

// Each planted tree and the one file whose import breaks its rule.
const PLANTED = [
  {
    fixture: 'grading-duckdb-outside',
    rule: 'duckdb-only-in-store-duckdb',
    from: 'apps/daemon/src/modules/grading/worker/x.ts',
  },
  {
    fixture: 'grading-subpath-outside',
    rule: 'grading-store-only-in-grading-worker',
    from: 'apps/daemon/src/modules/grading/index.ts',
  },
  {
    fixture: 'grading-imports-trade',
    rule: 'grading-no-network',
    from: 'packages/pricing/src/grading/x.ts',
  },
  // M2 review C-W5: AC27's node:https case.
  {
    fixture: 'grading-imports-https',
    rule: 'grading-no-network',
    from: 'apps/daemon/src/modules/grading/worker/x.ts',
  },
  // M2 review C-W4: R28, never through packages/store/src/index.ts.
  {
    fixture: 'grading-store-barrel',
    rule: 'grading-store-only-in-grading-worker',
    from: 'packages/store/src/index.ts',
  },
] as const;

describe('grading boundaries', () => {
  // The test cruises the whole repo: past the 5 s default under gate load (as boundaries.test.ts).
  it(
    'each fixture is one violation of its rule: @duckdb/node-api outside packages/store/src/duckdb, @exile-workbench/store/duckdb outside the grading worker, @exile-workbench/trade or node:https inside a grading folder, and the real tree has none',
    { timeout: 60_000 },
    async () => {
      const [repo, ...planted] = await Promise.all([
        cruise(repoRoot()),
        ...PLANTED.map(async (p) => cruise(tree(p.fixture))),
      ]);
      for (const [index, p] of PLANTED.entries()) {
        const result = planted[index];
        expect(result?.exitCode).not.toBe(0);
        // An unresolvable bare import also fires that rule beside it: only the S18 rules are counted.
        expect(result?.violations.filter((v) => isGradingRule(v.rule))).toEqual([
          expect.objectContaining({ rule: p.rule, from: p.from }),
        ]);
      }
      expect(repo.violations.filter((v) => isGradingRule(v.rule))).toEqual([]);
      // The real tree holds the edges the rules guard: open.ts reaches DuckDB, the worker the subpath.
      const edges = repo.modules.flatMap((m) => m.resolved.map((to) => `${m.source} -> ${to}`));
      expect(
        edges.some((e) => /^packages\/store\/src\/duckdb\/open\.ts -> .*@duckdb\//u.test(e)),
      ).toBe(true);
      expect(
        edges.some((e) =>
          e.startsWith(
            'apps/daemon/src/modules/grading/worker/run.ts -> packages/store/src/duckdb/',
          ),
        ),
      ).toBe(true);
    },
  );
});
