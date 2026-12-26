// @layer module. TS-TEST-20: vitest's forceRerunTriggers and the gate read the one run-all trigger list, read from the repo's config and planted ones.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import ts from 'typescript';
import { configDefaults } from 'vitest/config';
import { describe, expect, it } from 'vitest';
import config from '../../../vitest.config.ts';
import { RUN_ALL_TRIGGERS, runAllTrigger } from '../testing/budget-reporter.ts';
import { repoRoot } from './cruise.ts';
import { gateTriggerProblems, triggerProblems } from './vitest-config.ts';

type Matches = (path: string) => boolean;
const isMatcherOf = (
  v: unknown,
): v is (globs: readonly string[], how: { dot: boolean }) => Matches => typeof v === 'function';

/** The matcher vitest itself compares its forceRerunTriggers with. */
const vitestMatcher = (): Matches => {
  const matcherOf: unknown = createRequire(import.meta.resolve('vitest/config'))('picomatch');
  if (!isMatcherOf(matcherOf)) {
    throw new Error('vitest no longer brings picomatch. Fix: compare with the matcher it uses now');
  }
  return matcherOf(
    RUN_ALL_TRIGGERS.map((t) => `**/${t}`),
    { dot: true },
  );
};

describe('fitness: one run-all trigger list (TS-TEST-20)', () => {
  it('vitest reads its defaults plus every run-all trigger and nothing else, and the gate imports the same list', () => {
    // An empty list would match vacuously: the lockfile and the config folder are known members.
    expect(RUN_ALL_TRIGGERS).toEqual(
      expect.arrayContaining(['pnpm-lock.yaml', 'packages/config/!(fitness)/**/*']),
    );
    expect(triggerProblems(config, RUN_ALL_TRIGGERS)).toEqual([]);
    expect(
      gateTriggerProblems(ts.sys.readFile(join(repoRoot(), 'scripts/gate.mjs')) ?? ''),
    ).toEqual([]);
  });

  it.each([
    ['packages/config/knip.json', false],
    ['packages/config/tsconfig.json', true],
    ['packages/config/fitness/registry.test.ts', false],
    ['packages/config/testing/index.ts', true],
    ['packages/config/eslint/rules/x.js', true],
    ['patches/notes.patch', true],
    ['patches/.keep', true],
    ['patches/apt/0004-set-clipboard.patch', false],
    ['patches/ee2/0001-mount-panel.patch', false],
    ['patches/pob1/0001-x.patch', true],
    ['patches/apt/readme.txt', true],
    ['patches/apt/sub/x.patch', true],
    ['patches/ee2/list.json', true],
    ['apps/overlay/test/patches/apt-tray.test.ts', false],
    ['.gitmodules', true],
    ['docs/adr/0008-tests.md', false],
  ])(
    "vitest's matcher and the gate's read the list alike: %s runs everything: %s",
    (file, isRunAll) => {
      expect(vitestMatcher()(`D:/src/repo/${file}`)).toBe(isRunAll);
      expect(runAllTrigger(file) !== undefined).toBe(isRunAll);
    },
  );

  it('a trigger vitest misses, an unanchored one, one only vitest reads and a gate with its own copy are each named', () => {
    const planted = {
      test: {
        forceRerunTriggers: [
          ...configDefaults.forceRerunTriggers,
          '**/package.json',
          'tsconfig.json',
          '**/extra.json',
        ],
      },
    };

    expect(triggerProblems(planted, ['package.json', 'pnpm-lock.yaml', 'tsconfig.json'])).toEqual([
      'TS-TEST-20: vitest forceRerunTriggers lacks **/pnpm-lock.yaml. Fix: build it from RUN_ALL_TRIGGERS (budget-reporter.ts)',
      'TS-TEST-20: vitest forceRerunTriggers lacks **/tsconfig.json. Fix: build it from RUN_ALL_TRIGGERS (budget-reporter.ts)',
      'TS-TEST-20: vitest forceRerunTriggers has tsconfig.json, which the gate does not read. Fix: add it to RUN_ALL_TRIGGERS instead',
      'TS-TEST-20: vitest forceRerunTriggers has **/extra.json, which the gate does not read. Fix: add it to RUN_ALL_TRIGGERS instead',
    ]);
    expect(gateTriggerProblems("const RUN_ALL_TRIGGERS = ['package.json'];\n")).toEqual([
      'TS-TEST-20: scripts/gate.mjs does not import RUN_ALL_TRIGGERS from packages/config/testing/budget-reporter.ts. Fix: read the one list, never a copy',
    ]);
  });
});
