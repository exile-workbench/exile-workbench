// TS-TEST-7 and TS-TEST-20: the root vitest config read as the object vitest itself loads, and the two checks over it;
// the gate's side of TS-TEST-20 is its import of the one list.
import { configDefaults } from 'vitest/config';
import { fieldOf, listOf } from './standard-config.ts';

/** Each project's name and its own `test` block, unnamed ones as `?`. */
const projects = (config: unknown): readonly { name: string; test: unknown }[] =>
  listOf(fieldOf(fieldOf(config, 'test'), 'projects')).map((project) => {
    const test = fieldOf(project, 'test');
    const name = fieldOf(test, 'name');
    return { name: typeof name === 'string' ? name : '?', test };
  });

/** One vitest project's file globs: a file runs there when an `include` glob matches and no `exclude` glob does. */
export type ProjectGlobs = {
  readonly include: readonly string[];
  readonly exclude: readonly string[];
};

/** TS-TEST-1: each project's own `include` and `exclude` globs. */
export const projectGlobs = (config: unknown): readonly ProjectGlobs[] =>
  projects(config).map((project) => ({
    include: listOf(fieldOf(project.test, 'include')).map(String),
    exclude: listOf(fieldOf(project.test, 'exclude')).map(String),
  }));

/** The names of the config's projects, so a test can prove the project walk saw them. */
export const projectNames = (config: unknown): readonly string[] =>
  projects(config).map((project) => project.name);

/**
 * TS-TEST-7: the root `test.expect.requireAssertions` is true and no project turns it off or drops `extends: true`
 * (a project without it starts from vitest's defaults, where a test with no assertion passes).
 */
export const requireAssertionsProblems = (config: unknown): readonly string[] => [
  ...(fieldOf(fieldOf(fieldOf(config, 'test'), 'expect'), 'requireAssertions') === true
    ? []
    : [
        'TS-TEST-7: vitest.config.ts test.expect.requireAssertions is not true. Fix: set expect: { requireAssertions: true } in the root test block',
      ]),
  ...listOf(fieldOf(fieldOf(config, 'test'), 'projects')).flatMap((project, index) => {
    const name = projects(config)[index]?.name ?? '?';
    const own = fieldOf(fieldOf(fieldOf(project, 'test'), 'expect'), 'requireAssertions');
    return [
      ...(fieldOf(project, 'extends') === true
        ? []
        : [
            `TS-TEST-7: vitest project ${name} does not extend the root config. Fix: add extends: true`,
          ]),
      ...(own === undefined || own === true
        ? []
        : [
            `TS-TEST-7: vitest project ${name} sets requireAssertions ${JSON.stringify(own)}. Fix: delete the override`,
          ]),
    ];
  }),
];

/**
 * TS-TEST-20: vitest's `forceRerunTriggers` as a set equals vitest's defaults plus each run-all trigger under a leading
 * any-folder glob (vitest matches absolute paths), so the list the gate reads and the one vitest reads are one list.
 */
export const triggerProblems = (
  config: unknown,
  triggers: readonly string[],
): readonly string[] => {
  const actual = new Set(
    listOf(fieldOf(fieldOf(config, 'test'), 'forceRerunTriggers')).map(String),
  );
  const wanted = new Set([...configDefaults.forceRerunTriggers, ...triggers.map((t) => `**/${t}`)]);
  return [
    ...[...wanted]
      .filter((t) => !actual.has(t))
      .map(
        (t) =>
          `TS-TEST-20: vitest forceRerunTriggers lacks ${t}. Fix: build it from RUN_ALL_TRIGGERS (budget-reporter.ts)`,
      ),
    ...[...actual]
      .filter((t) => !wanted.has(t))
      .map(
        (t) =>
          `TS-TEST-20: vitest forceRerunTriggers has ${t}, which the gate does not read. Fix: add it to RUN_ALL_TRIGGERS instead`,
      ),
  ];
};

const GATE_IMPORT =
  /^import \{[^}]*\bRUN_ALL_TRIGGERS\b[^}]*\} from '\.\.\/packages\/config\/testing\/budget-reporter\.ts';$/mu;

/** TS-TEST-20: the gate's text imports RUN_ALL_TRIGGERS from budget-reporter.ts, the list vitest reads. */
export const gateTriggerProblems = (gateText: string): readonly string[] =>
  GATE_IMPORT.test(gateText)
    ? []
    : [
        'TS-TEST-20: scripts/gate.mjs does not import RUN_ALL_TRIGGERS from packages/config/testing/budget-reporter.ts. Fix: read the one list, never a copy',
      ];
