// @layer unit. TS-TEST-22: the lint rule reports each banned import and global in a `// @layer unit` file, and nothing in a module file or a file with no header.
import { Linter } from 'eslint';
import { describe, expect, it } from 'vitest';
import { unitLayerRule } from '../eslint/unit-layer-rule.js';

const lint = (code: string): string[] =>
  new Linter({ configType: 'flat' })
    .verify(code, [
      {
        plugins: { local: { rules: { 'unit-layer-io': unitLayerRule } } },
        languageOptions: { ecmaVersion: 'latest', sourceType: 'module' },
        rules: { 'local/unit-layer-io': 'error' },
      },
    ])
    .map((m) => `${m.ruleId ?? 'parse'}: ${m.message}`);

const MODULES = [
  'node:child_process',
  'node:net',
  'node:http',
  'node:https',
  'node:dgram',
  'node:fs',
  'node:fs/promises',
  'node:timers',
  'node:timers/promises',
  'node:worker_threads',
  'fs',
] as const;
const GLOBALS = ['setTimeout', 'setInterval', 'setImmediate', 'fetch'] as const;

const UNIT = '// @layer unit. a test\n';
const MODULE = '// @layer module. a test\n';

describe('unit-layer lint rule', () => {
  it.each(MODULES)('reports an import of %s in a unit file', (name) => {
    expect(lint(`${UNIT}import x from '${name}';\nexport const y = x;\n`)).toEqual([
      `local/unit-layer-io: A @layer unit file imports ${name}. Fix: pass a fake through deps (the fake clock: packages/store/testing/fake-clocks.ts), or relabel the file @layer module.`,
    ]);
  });

  it('reports a re-export and a dynamic import of a banned module', () => {
    const found = lint(
      `${UNIT}export { spawn } from 'node:child_process';\nexport const load = () => import('node:fs');\n`,
    );
    expect(found).toHaveLength(2);
    expect(
      found.every((m) => m.startsWith('local/unit-layer-io: A @layer unit file imports')),
    ).toBe(true);
  });

  it.each(GLOBALS)('reports the global %s in a unit file, bare and through globalThis', (name) => {
    expect(lint(`${UNIT}${name}(() => {});\nglobalThis.${name}(() => {});\n`)).toEqual([
      `local/unit-layer-io: A @layer unit file uses the global ${name}. Fix: pass a fake through deps (the fake clock: packages/store/testing/fake-clocks.ts), or relabel the file @layer module.`,
      `local/unit-layer-io: A @layer unit file uses the global ${name}. Fix: pass a fake through deps (the fake clock: packages/store/testing/fake-clocks.ts), or relabel the file @layer module.`,
    ]);
  });

  it.each([
    ['require', `const fs = require('node:fs');\nexport const x = fs;\n`],
    [
      'createRequire',
      `import { createRequire } from 'node:module';\nexport const r = createRequire(import.meta.url);\n`,
    ],
    [
      'module.createRequire',
      `import m from 'node:module';\nexport const r = m.createRequire(import.meta.url);\n`,
    ],
    ['import()', `const name = 'node:fs';\nexport const load = () => import(name);\n`],
  ])('reports a module load by %s that the rule cannot read in a unit file', (how, body) => {
    expect(lint(`${UNIT}${body}`)).toEqual([
      `local/unit-layer-io: A @layer unit file loads a module by ${how}, which hides it from this rule. Fix: a literal import, or relabel the file @layer module.`,
    ]);
    expect(lint(`${MODULE}${body}`)).toEqual([]);
  });

  it('reports fake timers that advance with real time in a unit file', () => {
    const body = `vi.useFakeTimers({ shouldAdvanceTime: true });\n`;
    expect(lint(`${UNIT}${body}`)).toEqual([
      'local/unit-layer-io: A @layer unit file runs fake timers with shouldAdvanceTime, which advance on the real clock. Fix: advance them by hand (vi.advanceTimersByTime), or relabel the file @layer module.',
    ]);
    expect(lint(`${UNIT}vi.useFakeTimers({ toFake: ['setTimeout'] });\n`)).toEqual([]);
    expect(lint(`${MODULE}${body}`)).toEqual([]);
  });

  it('leaves a local binding of the same name alone', () => {
    expect(lint(`${UNIT}const setTimeout = (f) => f();\nsetTimeout(() => {});\n`)).toEqual([]);
  });

  it('reports nothing in a module file or a file with no header', () => {
    const body = `import { spawn } from 'node:child_process';\nsetTimeout(() => {});\nexport const s = spawn;\n`;
    expect(lint(`${MODULE}${body}`)).toEqual([]);
    expect(lint(`// a file with no layer header\n${body}`)).toEqual([]);
  });

  it('allows node:path and the fake clock in a unit file', () => {
    expect(
      lint(
        `${UNIT}import { join } from 'node:path';\nimport { FakeMonoClock } from './fake-clocks.ts';\nexport const a = [join, FakeMonoClock];\n`,
      ),
    ).toEqual([]);
  });
});
