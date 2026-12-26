// The one vitest config of the repo (ADR-0008): every package's colocated tests, the network guard, the child check and the unit-layer guard as setup files.
// Two projects because one vue() plugin compiles every .vue file with the one compiler it finds: the
// overlay's components need EE2's Vue 3.2.37 compiler, the Hub's and the kit's the hub catalog's Vue 3.5
// (S14 R30, D-S14P-5). Every test file lands in exactly one of the two include lists.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { configDefaults, defineConfig, type TestProjectInlineConfiguration } from 'vitest/config';
import {
  RUN_ALL_TRIGGERS,
  createBudgetReporter,
} from './packages/config/testing/budget-reporter.ts';
import { loadScaledMs } from './packages/config/testing/calibration.ts';
import { orderFor } from './packages/config/testing/longest-first.ts';
import { namedFiles, oncePerRun, projectsHolding } from './packages/config/testing/named-files.ts';
import { OWN_LEG_GLOBS, OWN_LEG_PROJECTS } from './scripts/own-leg-tests.mjs';
import { folderGlobs, repoFile, sharedUnitFiles, splitUnits } from './scripts/unit-files.mjs';

type Compiler = NonNullable<NonNullable<Parameters<typeof vue>[0]>['compiler']>;

// vue/compiler-sfc as the package at `manifest` resolves it.
const compilerFrom = (manifest: string): Compiler => {
  // lift-verified 2026-10-31 no-unsafe-assignment fires without it: require() answers any.
  // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- each Vue line's own compiler-sfc, loaded by path
  const compiler: Compiler = createRequire(new URL(manifest, import.meta.url))('vue/compiler-sfc');
  return compiler;
};

const HUB_TESTS = ['packages/ui/**/*.test.ts', 'apps/daemon/hub/**/*.test.ts'] as const;
// The browser extension's tests run under WXT's Vitest plugin (its in-memory `browser`, S32 R17).
const BROWSER_EXT_TESTS = ['apps/browser-ext/**/*.test.ts'] as const;
const BROWSER_EXT_DOM_TESTS = [
  'apps/browser-ext/**/*.content.test.ts',
  'apps/browser-ext/src/pages/**/*.test.ts',
] as const;
// The extension's e2e files read the folder their project's globalSetup builds once per run (S32 R19).
const BROWSER_EXT_E2E_TESTS = ['apps/browser-ext/**/*.e2e.test.ts'] as const;
// The files that start real engines, over half of the suite's time.
const POB_E2E_TESTS = ['packages/pob/**/*.e2e.test.ts'] as const;
const ALL_TESTS = [
  'apps/*/**/*.test.ts',
  'packages/*/**/*.test.ts',
  'tools/*/**/*.test.ts',
  'scripts/**/*.test.ts',
] as const;

const hubProject = (): TestProjectInlineConfiguration => ({
  extends: true,
  // The kit and the Hub page, on the hub catalog's compiler.
  plugins: [vue({ compiler: compilerFrom('./packages/ui/package.json') })],
  resolve: {
    alias: { '@hub': fileURLToPath(new URL('./apps/daemon/hub/src', import.meta.url)) },
  },
  test: { name: 'hub-vue', include: [...HUB_TESTS] },
});

/** Each loads WXT anew, seconds of a run. */
const extensionProjects = async (): Promise<TestProjectInlineConfiguration[]> => {
  const { WxtVitest } = await import('wxt/testing/vitest-plugin');
  return [
    {
      extends: true,
      // The extension's tests: WXT's plugin reads apps/browser-ext/wxt.config.ts.
      plugins: [WxtVitest({ root: 'apps/browser-ext' })],
      test: {
        name: 'browser-ext',
        include: [...BROWSER_EXT_TESTS],
        exclude: [
          '**/node_modules/**',
          '**/.output/**',
          ...BROWSER_EXT_DOM_TESTS,
          ...BROWSER_EXT_E2E_TESTS,
        ],
      },
    },
    {
      extends: true,
      // The e2e files: wxt build runs once here, before any of them, and they only read .output/chrome-mv3.
      plugins: [WxtVitest({ root: 'apps/browser-ext' })],
      test: {
        name: 'browser-ext-e2e',
        include: [...BROWSER_EXT_E2E_TESTS],
        exclude: ['**/node_modules/**', '**/.output/**'],
        globalSetup: ['packages/config/testing/build-extension.ts'],
      },
    },
    {
      extends: true,
      // Content scripts and the page helpers run against a DOM (S32 R17).
      plugins: [WxtVitest({ root: 'apps/browser-ext' })],
      test: {
        name: 'browser-ext-dom',
        include: [...BROWSER_EXT_DOM_TESTS],
        exclude: ['**/node_modules/**', '**/.output/**'],
        environment: 'happy-dom',
      },
    },
  ];
};

/** Every project, or with files named those that hold them. */
const projectsFor = async (
  root: string,
  argv: readonly string[],
  named: readonly string[] | undefined,
): Promise<TestProjectInlineConfiguration[]> =>
  projectsHolding(
    [
      // The unit files of these two share their workers, in a project of their own (ADR-0008). The extension's few stay: each
      // project of theirs loads WXT anew, 2 s of every run and listing.
      ...splitUnits(
        () => [
          {
            extends: true,
            // The overlay's .vue components (S6 AC31 renders one), on EE2's compiler.
            plugins: [vue({ compiler: compilerFrom('./apps/overlay/package.json') })],
            test: {
              name: 'overlay-vue',
              include: [...ALL_TESTS],
              exclude: [
                '**/node_modules/**',
                '**/dist/**',
                ...HUB_TESTS,
                ...BROWSER_EXT_TESTS,
                ...OWN_LEG_GLOBS,
                ...POB_E2E_TESTS,
              ],
            },
          },
          hubProject(),
        ],
        oncePerRun(argv, () => sharedUnitFiles(root, named ?? ALL_TESTS)),
      ),
      // The budget and native tests run in their own gate legs (S7 R16, S9 R47), so each kind has a project: the gate's main run
      // filters them out by name (scripts/gate.mjs mainVitestArgs), as a CLI --exclude never reaches a project's list. No .vue file among them.
      ...Object.entries(OWN_LEG_PROJECTS).map(([name, include]) => ({
        extends: true as const,
        test: { name, include: [...include] },
      })),
      // After every other project: an engine a worker takes all the processors, and beside them a browser did not end and a window did
      // not draw in time (25.12.2026, 20 workers).
      {
        extends: true,
        test: { name: 'pob-e2e', include: [...POB_E2E_TESTS], sequence: { groupOrder: 1 } },
      },
      ...(named?.every((file) => !file.startsWith('apps/browser-ext/')) === true
        ? []
        : await extensionProjects()),
    ],
    named,
    folderGlobs,
  );

/** The config of this command line. */
const configOf = async (root: string, argv: readonly string[]) => {
  // `undefined` = the run names no files: every project, every file.
  const named = namedFiles(argv, repoFile(root));
  return defineConfig({
    test: {
      // No root include: a project with extends: true concatenates it with its own (each project sets its own).
      exclude: ['**/node_modules/**', '**/dist/**'],
      // The daemon bundle is built once per run, before any test file reads it (testDaemonDist), unless no named file does.
      globalSetup: [
        'packages/config/testing/run-id.ts',
        'packages/config/testing/build-daemon.ts',
        'apps/overlay/test/hold-refused-ports.ts',
      ],
      setupFiles: [
        'packages/config/testing/network-guard.ts',
        'packages/config/testing/children.ts',
        'packages/config/testing/unit-layer-guard.ts',
      ],
      expect: { requireAssertions: true },
      // Here and not on the command line: vitest 5.0.5 hands --testTimeout to the projects and drops --hookTimeout.
      hookTimeout: loadScaledMs(10_000),
      // R19: every file is held to the budget of its @layer header.
      reporters: ['default', createBudgetReporter()],
      // vitest matches these against absolute paths: a repo-relative entry needs the `**/` anchor.
      forceRerunTriggers: [
        ...configDefaults.forceRerunTriggers,
        ...RUN_ALL_TRIGGERS.map((t) => `**/${t}`),
      ],
      // Over all projects by the last run's times: it orders the files and leaves none out.
      sequence: orderFor(process.argv),
      experimental: { recordDependencies: true },
      projects: await projectsFor(root, argv, named),
    },
  });
};

export default await configOf(import.meta.dirname, process.argv.slice(2));
