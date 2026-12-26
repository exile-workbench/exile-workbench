// @layer module. R20, TS-SHAPE-13/14: the repo's no-restricted-syntax settings, resolved for a daemon file and a test file, flag module-level mutable state and leave state inside a factory alone.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import { restrictedSyntax } from '../eslint/selectors.js';
import { readFixture } from '../testing/index.ts';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const FIXTURES = 'packages/config/fitness/fixtures/module-state';

// Every no-restricted-syntax block the real config spreads, matched per file by ESLint itself. The
// rule is syntax-only, so the untyped parser does: no plugin load, no type program.
const lint = (code: string, repoRelPath: string) =>
  new Linter({ configType: 'flat', cwd: repoRoot })
    .verify(
      code,
      [...restrictedSyntax, { files: ['**/*.ts'], languageOptions: { parser: tseslint.parser } }],
      { filename: join(repoRoot, repoRelPath) },
    )
    .map((m) => ({ file: repoRelPath, line: m.line, rule: m.ruleId, message: m.message }));

const STATE = /shared mutable state/;

describe('fitness: no module-level mutable state', () => {
  it.each(['apps/daemon/src/planted-state.ts', 'packages/store/src/planted-state.test.ts'])(
    'a planted let, instance and object at module level in %s are each flagged naming the file',
    (path) => {
      const found = lint(readFixture(`${FIXTURES}/planted.ts.txt`), path);

      expect(found.map(({ file, line, rule }) => ({ file, line, rule }))).toEqual([
        { file: path, line: 2, rule: 'no-restricted-syntax' },
        { file: path, line: 3, rule: 'no-restricted-syntax' },
        { file: path, line: 4, rule: 'no-restricted-syntax' },
      ]);
      expect(found.every((f) => STATE.test(f.message))).toBe(true);
    },
  );

  it('state kept inside a factory and a frozen module-level object pass', () => {
    const path = 'apps/daemon/src/planted-clean.ts';

    // The same path flags the planted file, so the clean pass is not an absent rule.
    expect(lint(readFixture(`${FIXTURES}/planted.ts.txt`), path).length).toBeGreaterThan(0);
    expect(lint(readFixture(`${FIXTURES}/clean.ts.txt`), path)).toEqual([]);
  });
});
