// @layer module. ADR-0008: over this repo's own tree, a patch selects the tests that read it and no
// others, a source of a built program the tests that run it, and a file no rule knows runs everything with its name.
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { runAllTrigger } from '../../packages/config/testing/budget-reporter.ts';
import { loadScaledMs } from '../../packages/config/testing/index.ts';
import { git } from '../gate.mjs';
import { LEFT_TO_THE_WHOLE_RUN } from './near.mjs';
import { BUILDS, changeReaders, fullRunReason, patchReaders, treeReaders } from './readers.mjs';
import { loadRepo } from './repo.mjs';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const APT = 'patches/apt/0004-set-clipboard.patch';
const EE2_OVERLAY = 'patches/ee2/0001-mount-panel.patch';
const EE2_DAEMON = 'patches/ee2/0012-item-property-rows.patch';

const OVERLAY_E2E = 'apps/overlay/test/e2e/start.e2e.test.ts';
const APT_PATCH_TEST = 'apps/overlay/test/patches/apt-tray.test.ts';
const EE2_PATCH_TEST = 'apps/overlay/test/patches/ee2-mount.test.ts';
const BUDGET = 'apps/overlay/build/patch-budget.test.ts';
const APT_CORE = 'packages/game-data/src/apt/core.test.ts';
const EE2_CORE = 'packages/game-data/src/ee2/core.test.ts';
const DAEMON_E2E = 'apps/daemon/test/bundle.e2e.test.ts';
const EXTENSION_E2E = 'apps/browser-ext/test/e2e/pairing.e2e.test.ts';
const POB_E2E = 'packages/pob/test/plan.e2e.test.ts';
const PATHS = 'packages/trade/src/client/paths.test.ts';
// Never written whole: this file would then be its reader.
const UNKNOWN = 'somewhere/new'.concat('.bin');
// Of each kind one test; the last two read no patch.
const SAMPLE = [
  OVERLAY_E2E,
  APT_PATCH_TEST,
  EE2_PATCH_TEST,
  BUDGET,
  APT_CORE,
  EE2_CORE,
  DAEMON_E2E,
  POB_E2E,
  PATHS,
] as const;

const among = (
  picked: readonly { readonly f: string }[],
  files: readonly string[],
): readonly string[] => files.filter((f) => picked.some((p) => p.f === f));

describe('what a change reaches with no import', () => {
  let repo: Awaited<ReturnType<typeof loadRepo>>;
  beforeAll(async () => {
    repo = await loadRepo(REPO, git);
  }, loadScaledMs(30_000));

  it('the sampled tests, each build program and what uses it are in the tree: a renamed one fails here', () => {
    const wanted = [...SAMPLE, EXTENSION_E2E, ...BUILDS.map((b) => b.program)];
    const unused = BUILDS.filter((b) => !b.users(repo).some((f) => repo.files.includes(f)));

    expect(wanted.filter((f) => !repo.files.includes(f))).toEqual([]);
    expect(unused.map((b) => b.name)).toEqual([]);
  });

  it.each([
    [APT, [OVERLAY_E2E, APT_PATCH_TEST, BUDGET, APT_CORE, DAEMON_E2E]],
    [EE2_OVERLAY, [OVERLAY_E2E, EE2_PATCH_TEST, BUDGET]],
    [EE2_DAEMON, [OVERLAY_E2E, EE2_PATCH_TEST, BUDGET, EE2_CORE, DAEMON_E2E]],
  ])('%s selects its own readers alone and is no full run', (patch, readers) => {
    expect(among(patchReaders(repo, [patch]), SAMPLE)).toEqual(readers);
    expect(fullRunReason(repo, [patch])).toBeUndefined();
  });

  it('a source of the overlay selects the tests of the built overlay, one of the daemon those that start the built daemon', () => {
    const overlay = changeReaders(repo, ['apps/overlay/src/main/launcher/login-window.ts']);
    const daemon = changeReaders(repo, ['apps/daemon/src/start/store.ts']);
    const files = [OVERLAY_E2E, DAEMON_E2E, EXTENSION_E2E, POB_E2E];

    expect(
      among(
        overlay.filter((p) => p.why.startsWith('runs ')),
        files,
      ),
    ).toEqual([OVERLAY_E2E]);
    expect(
      among(
        daemon.filter((p) => p.why.startsWith('runs ')),
        files,
      ),
    ).toEqual([DAEMON_E2E, EXTENSION_E2E]);
  });

  it('a deleted fixture still selects the tests that name its folder', () => {
    const gone = 'packages/contracts/fixtures/backup/gone.json';
    const reader = 'packages/contracts/src/backup/program-output.test.ts';

    expect(repo.files).not.toContain(gone);
    expect(among(changeReaders(repo, [gone]), [reader])).toEqual([reader]);
  });

  it.each([
    [
      'apps/browser-ext/test/probe/stub-ext/manifest.json',
      'apps/browser-ext/test/probe/platform.e2e.test.ts',
    ],
    ['packages/store/src/agent/characters.ts', 'packages/store/src/market-watch/deferrals.test.ts'],
  ])('%s selects %s, which reads its folder', (changed, reader) => {
    expect(repo.files).toContain(changed);
    expect(among(changeReaders(repo, [changed]), [reader])).toEqual([reader]);
  });

  it("the extension's config selects every test of the extension: vitest loads it for each", () => {
    const own = repo.files.filter((f) => /^apps\/browser-ext\/.*\.test\.ts$/u.test(f));

    expect(own.length).toBeGreaterThan(40);
    expect(among(changeReaders(repo, ['apps/browser-ext/wxt.config.ts']), own)).toEqual(own);
  });

  it('each test pnpm t leaves out of the tree judges is one of them still', () => {
    expect(among(treeReaders(repo), Object.keys(LEFT_TO_THE_WHOLE_RUN))).toEqual(
      Object.keys(LEFT_TO_THE_WHOLE_RUN),
    );
  });

  it('the fitness tests run on every change, and no e2e test joins them from outside their folder', () => {
    const picked = treeReaders(repo).map(({ f }) => f);
    const outside = picked.filter((f) => !f.startsWith('packages/config/fitness/'));

    expect(picked).toContain('packages/config/fitness/registry.test.ts');
    expect(outside.filter((f) => /^\/\/ @layer e2e\b/u.test(repo.text(f)))).toEqual([]);
  });

  it.each([
    ['patches/notes.patch', 'run-all trigger patches/notes.patch'],
    ['patches/pob1/0001-x.patch', 'run-all trigger patches/pob1/0001-x.patch'],
    ['patches/apt/readme.txt', 'run-all trigger patches/apt/readme.txt'],
    ['patches/apt/sub/x.patch', 'run-all trigger patches/apt/sub/x.patch'],
    ['patches/ee2/list.json', 'run-all trigger patches/ee2/list.json'],
    ['patches/loose.test.ts', 'an unmapped path under patches/ patches/loose.test.ts'],
    ['PNPM-LOCK.yaml', 'run-all trigger PNPM-LOCK.yaml'],
    ['packages\\config\\testing\\index.ts', 'run-all trigger packages\\config\\testing\\index.ts'],
    ['vendor/apt', 'a vendor pin or file vendor/apt'],
    ['packages/pob/package.json', 'a package manifest packages/pob/package.json'],
    [UNKNOWN, `no test is known to read ${UNKNOWN}`],
  ])('%s runs everything and says why', (file, why) => {
    expect(fullRunReason(repo, ['docs/adr/0008-tests.md', file])).toBe(why);
  });

  it('prose, a fitness test and knip.json are no reason to run everything', () => {
    const files = [
      'docs/adr/0008-tests.md',
      'packages/config/fitness/registry.test.ts',
      'packages/config/knip.json',
    ];

    expect(fullRunReason(repo, files)).toBeUndefined();
    expect(files.map((f) => runAllTrigger(f))).toEqual([undefined, undefined, undefined]);
  });
});
