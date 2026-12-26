// @layer module. TS-MOD-11: every daemon module folder holds an index.ts with exactly one defineModule value and a README.md, read from the repo and a planted tree.
import { describe, expect, it } from 'vitest';
import { byCodeUnit } from './by-code-unit.ts';
import { MODULES_DIR, moduleNames, repoRoot, tree } from './cruise.ts';
import { moduleShapeViolations } from './module-shape.ts';

describe('fitness: every module folder has its shape', () => {
  it('every module folder of the repo has index.ts with one defineModule and a README.md, every folder read', () => {
    // A modules folder read empty would pass vacuously: the start-critical modules are known members.
    expect(moduleNames(repoRoot())).toEqual(
      expect.arrayContaining(['status', 'settings', 'trade', 'hub']),
    );
    expect(moduleShapeViolations(repoRoot())).toEqual([]);
  });

  it('a folder with no index.ts, one with two exported defineModule values (with comment marks inside strings), one naming it only in comments, one that does not export it and one with no README.md are each named', () => {
    const root = tree('module-shape');

    // Positive control: the clean folder was read too, so its absence from the list is a pass.
    expect(moduleNames(root).toSorted(byCodeUnit)).toEqual([
      'commented',
      'good',
      'no-index',
      'no-readme',
      'two',
      'unexported',
    ]);
    expect(moduleShapeViolations(root).toSorted(byCodeUnit)).toEqual([
      `TS-MOD-11: ${MODULES_DIR}/commented/index.ts exports 0 defineModule values. Fix: export exactly one defineModule({...}) value`,
      `TS-MOD-11: ${MODULES_DIR}/no-index has no index.ts. Fix: add index.ts exporting one defineModule({...}) value`,
      `TS-MOD-11: ${MODULES_DIR}/no-readme has no README.md. Fix: add one naming what the module owns`,
      `TS-MOD-11: ${MODULES_DIR}/two/index.ts exports 2 defineModule values. Fix: export exactly one defineModule({...}) value`,
      `TS-MOD-11: ${MODULES_DIR}/unexported/index.ts exports 0 defineModule values. Fix: export exactly one defineModule({...}) value`,
    ]);
  });
});
