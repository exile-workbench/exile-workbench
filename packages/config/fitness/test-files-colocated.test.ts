// @layer module. TS-TEST-1: every test file runs under a vitest include and sits beside its subject, read from the repo and planted lists.
import { describe, expect, it } from 'vitest';
import config from '../../../vitest.config.ts';
import { repoRoot } from './cruise.ts';
import { colocationViolations, repoFiles, type LoneTest } from './test-files-colocated.ts';
import { projectGlobs } from './vitest-config.ts';

const BUILT_EXTENSION =
  'S32 R19: an e2e test of the built extension; its subject is .output/chrome-mv3, built once by build-extension.ts';
const PATCHED_TREE =
  'S6 R1: a test of one patch under patches/ applied to a copy of the vendored tree; its subject is the patch';
const KIT_FOLDER =
  'S14 R28: mounts the kit components of the sibling component folders under happy-dom; its subject is the whole kit';

/** Tests whose subject is not in their own folder, each by exact path. */
const LONE_TESTS = [
  {
    file: 'apps/browser-ext/src/skeleton.test.ts',
    reason:
      "S32 R1, R5: reads the extension package's own files (package.json, wxt.config.ts, ignore lines) as data",
  },
  ...['manifest', 'ninja', 'pairing', 'pobbin-poe2', 'pobbin', 'standalone', 'tap'].map((name) => ({
    file: `apps/browser-ext/test/e2e/${name}.e2e.test.ts`,
    reason: BUILT_EXTENSION,
  })),
  {
    file: 'apps/daemon/hub/src/screens/market-empty.test.ts',
    reason: 'S15c R18: paints three screens of the sibling screen folders (Item, Dust, Meta)',
  },
  ...[
    'apt-events-origin',
    'apt-host-clipboard',
    'apt-mount',
    'apt-old-overlay-hotkeys',
    'apt-poe1-english-league',
    'apt-poe1-hidden-reasons',
    'apt-poe1-mount',
    'apt-poe1-prices',
    'apt-poe1-quick',
    'apt-poe1-securable',
    'apt-poe2-renderer',
    'apt-tray-launcher',
    'apt-tray',
    'currency-titles',
    'ee2-mount',
    'ee2-quick-wiring',
    'game-font',
    'league-follow-switch',
  ].map((name) => ({ file: `apps/overlay/test/patches/${name}.test.ts`, reason: PATCHED_TREE })),
  {
    file: 'packages/pricing/src/ninja/fixtures/provenance.test.ts',
    reason: 'S8 Task 1: checks the byte-copied fixtures of its own folder against PROVENANCE.md',
  },
  ...['composites', 'foundation', 'kit'].map((name) => ({
    file: `packages/ui/src/components/${name}.test.ts`,
    reason: KIT_FOLDER,
  })),
] as const satisfies readonly LoneTest[];

describe('fitness: every test runs and sits beside its subject (TS-TEST-1)', () => {
  it('every test file of the repo is run by exactly one vitest project and has its source beside it or a LONE_TESTS entry, every test read', () => {
    const files = repoFiles(repoRoot());

    // A walk or a config read that found nothing would pass vacuously: known members of both.
    expect(files).toEqual(
      expect.arrayContaining(['apps/daemon/src/main.ts', 'apps/daemon/src/bus.test.ts']),
    );
    expect(projectGlobs(config).flatMap((project) => project.include)).toEqual(
      expect.arrayContaining(['apps/*/**/*.test.ts']),
    );
    expect(colocationViolations(files, projectGlobs(config), LONE_TESTS)).toEqual([]);
  });

  it('a test no include matches, a test its only including project excludes, a test two projects run, a lone test, a stale entry are named; a test another project includes, a fitness test, a listed lone test and a test beside its source pass', () => {
    const files = [
      'docs/stray.test.ts',
      'apps/daemon/src/bus.ts',
      'apps/daemon/src/bus.test.ts',
      'apps/daemon/src/slow.budget.test.ts',
      'apps/daemon/src/own.native.test.ts',
      'apps/daemon/test/rogue.test.ts',
      'apps/daemon/test/listed.test.ts',
      'packages/config/fitness/repo.test.ts',
      'packages/config/fitness/twice.test.ts',
      'packages/store/src/types.d.ts',
      'packages/store/src/alone.test.ts',
    ];
    const projects = [
      {
        include: ['apps/*/**/*.test.ts', 'packages/*/**/*.test.ts'],
        exclude: ['**/*.budget.test.ts', '**/*.native.test.ts'],
      },
      { include: ['**/*.native.test.ts', '**/{twice.test.ts,other.test.ts}'], exclude: [] },
    ];

    expect(
      colocationViolations(files, projects, [
        { file: 'apps/daemon/test/listed.test.ts', reason: 'planted' },
        { file: 'apps/daemon/src/bus.test.ts', reason: 'stale' },
      ]),
    ).toEqual([
      'TS-TEST-1: packages/config/fitness/twice.test.ts is run by 2 vitest projects. Fix: exclude it from all but one (vitest.config.ts, scripts/unit-files.mjs)',
      'TS-TEST-1: docs/stray.test.ts is run by no vitest project (no include matches, or the including project excludes it). Fix: move it beside its subject under apps/, packages/, tools/ or scripts/',
      'TS-TEST-1: apps/daemon/src/slow.budget.test.ts is run by no vitest project (no include matches, or the including project excludes it). Fix: move it beside its subject under apps/, packages/, tools/ or scripts/',
      'TS-TEST-1: docs/stray.test.ts has no source file beside it. Fix: move it next to the code it tests, or name it in LONE_TESTS with its subject',
      'TS-TEST-1: apps/daemon/test/rogue.test.ts has no source file beside it. Fix: move it next to the code it tests, or name it in LONE_TESTS with its subject',
      'TS-TEST-1: packages/store/src/alone.test.ts has no source file beside it. Fix: move it next to the code it tests, or name it in LONE_TESTS with its subject',
      'TS-TEST-1: LONE_TESTS lists apps/daemon/src/bus.test.ts, which is no lone test any more. Fix: delete the entry',
    ]);
  });
});
