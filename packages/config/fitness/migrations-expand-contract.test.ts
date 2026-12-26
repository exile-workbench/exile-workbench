// @layer module. R20, TS-DATA-12: a release migration only expands, read from the repo's migration folders and planted trees.
import { describe, expect, it } from 'vitest';
import { repoRoot, tree } from './cruise.ts';
import { expandContractViolations, readMigrations } from './migration-files.ts';

describe('fitness: migrations only expand', () => {
  it('the repo has no DROP or RENAME outside a .contract.sql file, every folder read', () => {
    const files = readMigrations(repoRoot());

    // An unread folder would leave the violation list empty for the wrong reason.
    expect(files.length).toBeGreaterThan(3);
    expect(expandContractViolations(files)).toEqual([]);
  });

  it('a planted DROP and a planted RENAME are named, a clean file is not', () => {
    const planted = readMigrations(tree('mig-drop'));

    expect(expandContractViolations(planted)).toEqual([
      'packages/store/migrations/0002-b.sql',
      'packages/store/migrations/0003-c.sql',
    ]);
  });

  it('words in comments and strings, and a .contract.sql file, pass', () => {
    const clean = readMigrations(tree('mig-clean'));

    // The tree holds a DROP in a comment, one in a string and a contract file carrying both keywords.
    expect(clean.map((file) => file.path)).toEqual([
      'packages/store/migrations/0001-a.sql',
      'packages/store/migrations/0002-b.contract.sql',
    ]);
    expect(expandContractViolations(clean)).toEqual([]);
  });
});
