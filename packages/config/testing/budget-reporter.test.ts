// @layer e2e. AC19: the budget reporter over vitest's own objects: a file's import time counted, a red file with its reasons, a
// skipped test, a file with no header. What the gate makes of these lines: scripts/gate-verdicts.test.ts.
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { judgeFiles, readLayer } from './budget-reporter.ts';
import { loadScaledMs } from './calibration.ts';
import { dropRepo, readBack, runChild, writeRepo, type Files, type Run } from './gate-fixture.ts';

const VITEST = fileURLToPath(new URL('../../../node_modules/vitest/vitest.mjs', import.meta.url));
const REPORTER = new URL('./budget-reporter.ts', import.meta.url).href;
const UNIT_MS = 100;

/** vitest alone over planted files, with the reporter at small ceilings. */
const vitestOver = async (files: Files): Promise<Run> => {
  const root = writeRepo({
    'package.json': '{ "type": "module" }\n',
    'vitest.config.ts': `import { createBudgetReporter } from ${JSON.stringify(REPORTER)};\nconst ceilings = { unitMs: ${String(UNIT_MS)}, moduleMs: 5000 };\nexport default { test: { globals: true, reporters: ['default', createBudgetReporter({ ceilings })] } };\n`,
    ...files,
  });
  try {
    return await runChild(process.execPath, [VITEST, 'run'], root);
  } finally {
    dropRepo(root);
  }
};

const wait = (ms: number): string =>
  `await new Promise((done) => setTimeout(done, ${String(ms)}));`;
const passes = "test('passes', () => {\n  expect(1).toBe(1);\n});\n";

describe('budget reporter', () => {
  // Only a real run shows which of vitest's objects hold a hook's error, an import's time and a thrown value that is no Error.
  it(
    'names each slow file by its import and its tests, each red one with its reasons, a skipped test and a file with no header',
    { timeout: loadScaledMs(60_000) },
    async () => {
      const { code, out } = await vitestOver({
        'slow.test.ts': `// @layer unit.\ntest('sleeps', async () => {\n  ${wait(150)}\n  expect(1).toBe(1);\n});\n`,
        'import.test.ts': `// @layer unit.\n${wait(150)}\n${passes}`,
        'e2e.test.ts': `// @layer e2e.\n${wait(150)}\n${passes}`,
        'bare.test.ts': passes,
        'skip.test.ts': `// @layer unit.\ntest.skip('never', () => {});\n${passes}`,
        'red.test.ts':
          "// @layer unit.\ntest('hangs', () => new Promise(() => {}), 50);\n\ntest('compares', () => {\n  expect(1).toBe(2);\n});\n",
        'hook.test.ts': `// @layer unit.\ndescribe('suite', () => {\n  afterAll(() => new Promise(() => {}), 50);\n  ${passes}});\n`,
        // A thrown value that is no Error has no message: the reporter still prints.
        'thrown.test.ts':
          "// @layer unit.\ntest('an object', () => {\n  throw { code: 5 };\n});\n\ntest('nothing', () => {\n  throw null;\n});\n",
      });
      const lines = out.split('\n').map((l) => l.trim());
      const overMs = (file: string): number =>
        Number(
          new RegExp(`^budget: FAIL ${file} (\\d+) ms over the unit budget of 100 ms$`, 'mu').exec(
            out,
          )?.[1],
        );

      expect(code, out).toBe(1);
      // At least what the file sleeps, with no upper bound: a loaded machine only adds time.
      expect(overMs('slow.test.ts'), out).toBeGreaterThanOrEqual(149);
      expect(overMs('import.test.ts'), out).toBeGreaterThanOrEqual(149);
      expect(out).not.toContain('budget: FAIL e2e.test.ts');
      expect(out).toContain('budget: FAIL bare.test.ts has no "// @layer');
      expect(lines).toContain('test: SKIP skip.test.ts 1');
      expect(lines).toEqual(
        expect.arrayContaining([
          'test: FAIL red.test.ts',
          'test: WHY red.test.ts timeout: hangs: Test timed out in 50ms.',
          'test: WHY red.test.ts assertion: compares: expected 1 to be 2 // Object.is equality',
          'test: WHY hook.test.ts timeout: suite: Hook timed out in 50ms.',
          'test: FAIL thrown.test.ts',
        ]),
      );
      expect(out).toMatch(/^test: WHY thrown\.test\.ts error: an object: .+$/mu);
      expect(out).toMatch(/^test: WHY thrown\.test\.ts error: nothing: .+$/mu);
      expect(out).toMatch(/^budget: 8 files checked, \d over or unlabelled$/mu);
    },
  );

  // Only vitest shows that it marks such a file passed and still ends red: the gate reads that pair as a failure.
  it(
    'a passing file that leaks an unhandled rejection is no red file, and the run ends 1',
    { timeout: loadScaledMs(60_000) },
    async () => {
      const { code, out } = await vitestOver({
        'leak.test.ts': `// @layer unit.\ntest('leaks', async () => {\n  setTimeout(() => {\n    void Promise.reject(new Error('leaked'));\n  }, 10);\n  ${wait(150)}\n  expect(1).toBe(1);\n});\n`,
      });

      expect(code, out).toBe(1);
      expect(out).not.toContain('test: FAIL');
      // The words the gate knows such an error by, where a red file beside it would explain the exit.
      expect(out.split('\n').map((l) => l.trim())).toContain('Errors  1 error');
      expect(out).toMatch(/budget: FAIL leak\.test\.ts \d+ ms over/u);
    },
  );

  it('a file with no @layer header fails, an e2e or budget file has no budget, a module file has 5000 ms', () => {
    const ceilings = { unitMs: 1000, moduleMs: 5000 };
    const runs = [
      { file: 'none.test.ts', source: 'import x', durationMs: 10 },
      { file: 'e2e.test.ts', source: '// @layer e2e. x', durationMs: 90_000 },
      { file: 'budget.test.ts', source: '// @layer budget. x', durationMs: 90_000 },
      { file: 'module.test.ts', source: '// @layer module. x', durationMs: 4999 },
      { file: 'slow-module.test.ts', source: '// @layer module. x', durationMs: 5001 },
      { file: 'unit.test.ts', source: '// @layer unit. x', durationMs: 1000 },
      { file: 'slow-unit.test.ts', source: '// @layer unit. x', durationMs: 1500 },
    ];

    expect(judgeFiles(runs, ceilings)).toEqual([
      'budget: FAIL none.test.ts has no "// @layer unit|module|e2e|budget" line in its header comment. Fix: add the header its AC tag names.',
      'budget: FAIL slow-module.test.ts 5001 ms over the module budget of 5000 ms',
      'budget: FAIL slow-unit.test.ts 1500 ms over the unit budget of 1000 ms',
    ]);
    expect(readLayer(readBack(import.meta.dirname, 'budget-reporter.test.ts'))).toBe('e2e');
    expect(readLayer('// @layer units. x')).toBeUndefined();
    expect(readLayer('// A budget test.\n// @layer budget\nimport x')).toBe('budget');
    expect(readLayer('import x\n// @layer unit')).toBeUndefined();
  });
});
