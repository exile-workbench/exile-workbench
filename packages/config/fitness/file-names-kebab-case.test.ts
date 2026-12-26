// @layer module. R20, TS-SHAPE-12: file and folder names are kebab-case and .vue components PascalCase, walked from the repo and planted trees.
import { describe, expect, it } from 'vitest';
import { repoRoot, tree } from './cruise.ts';
import { badNames } from './file-names.ts';

describe('fitness: file and folder names are kebab-case', () => {
  it('no file or folder of the repo breaks the rule, apps and packages walked', () => {
    // A walk that found nothing would pass for the wrong reason: the planted tree is walked by the same code.
    expect(badNames(tree('names-bad')).length).toBeGreaterThan(0);
    expect(badNames(repoRoot())).toEqual([]);
  });

  it('a snake_case file, a camelCase file, a PascalCase folder and a kebab-case .vue are named', () => {
    expect(badNames(tree('names-bad'))).toEqual([
      'apps/daemon/src/BadFolder',
      'apps/daemon/src/bad_name.ts.txt',
      'apps/daemon/src/camelCase.ts.txt',
      'apps/hub/src/some-view.vue.txt',
    ]);
  });

  it('kebab-case names, a PascalCase .vue, dotfiles and READMEs pass', () => {
    expect(badNames(tree('names-clean'))).toEqual([]);
  });
});
