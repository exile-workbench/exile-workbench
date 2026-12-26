// @layer e2e. R20, TS-TOOL-3: every tsc, eslint, depcruise and knip enforcer of docs/standard is on in the config as stated, read from the real config (ESLint resolved per file) and planted trees.
import { describe, expect, it } from 'vitest';
import { repoRoot, tree } from './cruise.ts';
import { configProblems, readRows } from './standard-config.ts';

describe('fitness: docs/standard matches the config', () => {
  it('every enforcer row of the standard is in the resolved config, the rows read', async () => {
    // Rows read from the standard prove the check has a subject.
    expect(readRows(repoRoot()).length).toBeGreaterThan(100);
    expect(await configProblems(repoRoot())).toEqual([]);
  }, 60_000);

  it('a config that drifted from its standard is named row by row', async () => {
    expect(await configProblems(tree('std-drift'))).toEqual([
      'TS-X-1: tsc strict is not true in any tsconfig base',
      'TS-X-2: tsc noImplicitOverride is set in no tsconfig base',
      'TS-X-3: eslint no-var is not at error for a daemon, test or vue file',
      'TS-X-4: eslint eqeqeq is not at error for a daemon, test or vue file',
      'TS-X-5: depcruise rule no-circular is not at error',
      'TS-X-6: depcruise rule not-to-test is not in depcruise.cjs',
      'TS-X-7: knip rules.files is not at error',
    ]);
  });

  it('a config that carries every row passes, review rows ignored', async () => {
    expect(readRows(tree('std-good')).map((row) => row.id)).toHaveLength(7);
    expect(await configProblems(tree('std-good'))).toEqual([]);
  });
});
