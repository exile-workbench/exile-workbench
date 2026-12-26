// @layer module. TS-SHAPE-15 and TS-VUE-2 (D24): the moduleLoad selectors skip `.vue` files, where the top level of `<script setup>` is the setup body; every other restricted selector still holds there, and a `.ts` file keeps the moduleLoad selectors.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import vueParser from 'vue-eslint-parser';
import { describe, expect, it } from 'vitest';
import { restrictedSyntax } from '../eslint/selectors.js';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

// The real no-restricted-syntax blocks, the .ts and .vue parsers as index.js sets them. Syntax-only: no type program.
const lint = (code: string, repoRelPath: string) =>
  new Linter({ configType: 'flat', cwd: repoRoot })
    .verify(
      code,
      [
        ...restrictedSyntax,
        { files: ['**/*.ts'], languageOptions: { parser: tseslint.parser } },
        {
          files: ['**/*.vue'],
          languageOptions: { parser: vueParser, parserOptions: { parser: tseslint.parser } },
        },
      ],
      { filename: join(repoRoot, repoRelPath) },
    )
    .map((m) => ({ line: m.line, rule: m.ruleId, message: m.message }));

const SETUP = [
  '<script setup lang="ts">',
  "import { ref } from 'vue';",
  'const props = defineProps<{ n: number }>();',
  'const count = ref(props.n);',
  '</script>',
  '<template><p>{{ count }}</p></template>',
  '',
].join('\n');

const CALL = /A call at module load/;

describe('fitness: module load in vue script setup', () => {
  it('a .vue with a top-level defineProps and ref passes', () => {
    expect(lint(SETUP, 'apps/overlay/src/poe2-panel/Planted.vue')).toEqual([]);
  });

  it('a .vue keeps the other selectors: a module-level let is flagged', () => {
    const code = SETUP.replace('</script>', 'let shared = 0;\nexport { shared };\n</script>');
    const found = lint(code, 'apps/overlay/src/poe2-panel/Planted.vue');

    expect(
      found.some((f) => f.rule === 'no-restricted-syntax' && /Module-level let/.test(f.message)),
    ).toBe(true);
  });

  it('a .ts with a top-level call is still flagged', () => {
    const found = lint("const count = compute('x');\n", 'apps/overlay/src/poe2-panel/planted.ts');

    expect(found.map(({ line, rule }) => ({ line, rule }))).toEqual([
      { line: 1, rule: 'no-restricted-syntax' },
    ]);
    expect(found.every((f) => CALL.test(f.message))).toBe(true);
  });
});
