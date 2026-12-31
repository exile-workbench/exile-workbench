// TS-TEST-24: the test files that start a real program (Path of Building, Electron, Chrome, the daemon, a tool), each with what only that program can show. The `@layer e2e` header
// says that a file is one; this list says why it may be.
import type { SourceFile } from './process-tests-bounded.ts';

/** `shows` = what only the real program can show, the reason of each file of the group. */
export type RealProgram = {
  readonly program: string;
  readonly shows: string;
  readonly files: readonly string[];
};

export const REAL_PROGRAMS = [
  {
    program: 'the PoB process',
    shows:
      'the process itself: its numbers against the corpus, its memory, priority, sockets, writes and end',
    files: [
      'packages/pob/src/engine/lua-host.e2e.test.ts',
      'packages/pob/src/engine/node-process.e2e.test.ts',
      'packages/pob/test/corpus-poe1.e2e.test.ts',
      'packages/pob/test/corpus-poe2.e2e.test.ts',
      'packages/pob/test/held-build.e2e.test.ts',
      'packages/pob/test/pool.e2e.test.ts',
      'packages/pob/test/reference.e2e.test.ts',
      'packages/pob/test/try-request.e2e.test.ts',
    ],
  },
  {
    program: 'PoB behind the daemon',
    shows:
      'a copied item through the daemon to the real engine and back, on engines the daemon starts',
    files: [
      'apps/daemon/src/modules/pob/item-copy.e2e.test.ts',
      'apps/daemon/src/modules/pob/waystone.e2e.test.ts',
    ],
  },
  {
    program: 'PoB behind its own MCP server',
    shows: 'the built server between a client and the real engines: its streams, folders and end',
    files: ['apps/pob-mcp/src/main.e2e.test.ts'],
  },
  {
    program: 'Windows files',
    shows: 'what NTFS and a killed process leave of a file',
    files: ['packages/pob/test/replace.e2e.test.ts', 'packages/pob/test/save-stopped.e2e.test.ts'],
  },
  {
    program: 'PoB answers',
    shows:
      "what our Lua and PoB's own code make of a build together, read back from the kept answers",
    files: [
      'packages/pob/test/all-weapon-sets.e2e.test.ts',
      'packages/pob/test/breaks.e2e.test.ts',
      'packages/pob/test/carry.e2e.test.ts',
      'packages/pob/test/change-kinds-made-s43.e2e.test.ts',
      'packages/pob/test/change-kinds-poe1.e2e.test.ts',
      'packages/pob/test/change-kinds-s43.e2e.test.ts',
      'packages/pob/test/change-kinds.e2e.test.ts',
      'packages/pob/test/change.e2e.test.ts',
      'packages/pob/test/check-config.e2e.test.ts',
      'packages/pob/test/compare-hands.e2e.test.ts',
      'packages/pob/test/compare-staff.e2e.test.ts',
      'packages/pob/test/compare-tree.e2e.test.ts',
      'packages/pob/test/compare.e2e.test.ts',
      'packages/pob/test/defence.e2e.test.ts',
      'packages/pob/test/explain-request.e2e.test.ts',
      'packages/pob/test/export.e2e.test.ts',
      'packages/pob/test/facts-s43.e2e.test.ts',
      'packages/pob/test/granted-skills.e2e.test.ts',
      'packages/pob/test/hits-with.e2e.test.ts',
      'packages/pob/test/import-poe1.e2e.test.ts',
      'packages/pob/test/import-poe2.e2e.test.ts',
      'packages/pob/test/import-request.e2e.test.ts',
      'packages/pob/test/item-text.e2e.test.ts',
      'packages/pob/test/items-as-data.e2e.test.ts',
      'packages/pob/test/items.e2e.test.ts',
      'packages/pob/test/kinds-gems.e2e.test.ts',
      'packages/pob/test/kinds-items-poe1.e2e.test.ts',
      'packages/pob/test/kinds-items.e2e.test.ts',
      'packages/pob/test/link.e2e.test.ts',
      'packages/pob/test/list-request.e2e.test.ts',
      'packages/pob/test/listing-id.e2e.test.ts',
      'packages/pob/test/lists.e2e.test.ts',
      'packages/pob/test/load.e2e.test.ts',
      'packages/pob/test/lost.e2e.test.ts',
      'packages/pob/test/machine-code.e2e.test.ts',
      'packages/pob/test/market-poe1.e2e.test.ts',
      'packages/pob/test/market.e2e.test.ts',
      'packages/pob/test/paths.e2e.test.ts',
      'packages/pob/test/plan.e2e.test.ts',
      'packages/pob/test/probe.e2e.test.ts',
      'packages/pob/test/proposal.e2e.test.ts',
      'packages/pob/test/quest-rewards.e2e.test.ts',
      'packages/pob/test/rank-order.e2e.test.ts',
      'packages/pob/test/read-listing.e2e.test.ts',
      'packages/pob/test/refresh-character.e2e.test.ts',
      'packages/pob/test/refused.e2e.test.ts',
      'packages/pob/test/save.e2e.test.ts',
      'packages/pob/test/squire-commands.e2e.test.ts',
      'packages/pob/test/squire-skill.e2e.test.ts',
      'packages/pob/test/squire.e2e.test.ts',
      'packages/pob/test/trigger.e2e.test.ts',
      'packages/pob/test/try-poe1.e2e.test.ts',
      'packages/pob/test/try-poe2.e2e.test.ts',
      'packages/pob/test/try.e2e.test.ts',
      'packages/pob/test/uniques.e2e.test.ts',
      'packages/pob/test/waystone.e2e.test.ts',
      'packages/pob/test/weights-squire.e2e.test.ts',
      'packages/pob/test/weights.e2e.test.ts',
      'packages/pob/test/why-moved.e2e.test.ts',
      'packages/pob/test/why-poe1.e2e.test.ts',
      'packages/pob/test/why-poe2.e2e.test.ts',
      'packages/pob/test/why-popup.e2e.test.ts',
      'packages/pob/test/why-sources.e2e.test.ts',
      'packages/pob/test/why-worth.e2e.test.ts',
      'packages/pob/test/why-zero.e2e.test.ts',
      'packages/pob/test/writes.e2e.test.ts',
    ],
  },
  {
    program: 'the overlay',
    shows: 'the built overlay in Electron: its windows, focus, keys and drawn pages',
    files: [
      'apps/overlay/sim/poe1-sim.e2e.test.ts',
      'apps/overlay/sim/sim.e2e.test.ts',
      'apps/overlay/test/e2e/candidate-prices.e2e.test.ts',
      'apps/overlay/test/e2e/capture.e2e.test.ts',
      'apps/overlay/test/e2e/daemon-states.e2e.test.ts',
      'apps/overlay/test/e2e/deadly-search.e2e.test.ts',
      'apps/overlay/test/e2e/few-asks.e2e.test.ts',
      'apps/overlay/test/e2e/filter-input.e2e.test.ts',
      'apps/overlay/test/e2e/host-clipboard.e2e.test.ts',
      'apps/overlay/test/e2e/league-notice.e2e.test.ts',
      'apps/overlay/test/e2e/login-window.e2e.test.ts',
      'apps/overlay/test/e2e/low-window.e2e.test.ts',
      'apps/overlay/test/e2e/my-market.e2e.test.ts',
      'apps/overlay/test/e2e/panel-progress.e2e.test.ts',
      'apps/overlay/test/e2e/panel-render.e2e.test.ts',
      'apps/overlay/test/e2e/poe1-panel.e2e.test.ts',
      'apps/overlay/test/e2e/poe1-start.e2e.test.ts',
      'apps/overlay/test/e2e/price-trend.e2e.test.ts',
      'apps/overlay/test/e2e/price-units.e2e.test.ts',
      'apps/overlay/test/e2e/price-window-use.e2e.test.ts',
      'apps/overlay/test/e2e/quick-width.e2e.test.ts',
      'apps/overlay/test/e2e/scenarios.e2e.test.ts',
      'apps/overlay/test/e2e/screen-labels.e2e.test.ts',
      'apps/overlay/test/e2e/sign-in-window.e2e.test.ts',
      'apps/overlay/test/e2e/start.e2e.test.ts',
      'apps/overlay/test/e2e/waystone.e2e.test.ts',
    ],
  },
  {
    program: 'the extension',
    shows: 'the built extension in Chrome beside a daemon: permissions, tabs and messages',
    files: [
      'apps/browser-ext/test/e2e/manifest.e2e.test.ts',
      'apps/browser-ext/test/e2e/ninja.e2e.test.ts',
      'apps/browser-ext/test/e2e/pairing.e2e.test.ts',
      'apps/browser-ext/test/e2e/pobbin-poe2.e2e.test.ts',
      'apps/browser-ext/test/e2e/pobbin.e2e.test.ts',
      'apps/browser-ext/test/e2e/standalone.e2e.test.ts',
      'apps/browser-ext/test/e2e/tap.e2e.test.ts',
      'apps/browser-ext/test/harness/harness.e2e.test.ts',
    ],
  },
  {
    program: 'the daemon',
    shows: 'the daemon as it is built and wired: its start, routes, locks, workers and end',
    files: [
      'apps/daemon/scripts/gen-store-types.test.ts',
      'apps/daemon/src/modules/liquidity/rebuild.e2e.test.ts',
      'apps/daemon/src/start/plugins.module.test.ts',
      'apps/daemon/src/start/rebuild.e2e.test.ts',
      'apps/daemon/test/agent-doors.e2e.test.ts',
      'apps/daemon/test/backup-exe.e2e.test.ts',
      'apps/daemon/test/backup-job.e2e.test.ts',
      'apps/daemon/test/backup-parity.e2e.test.ts',
      'apps/daemon/test/bundle-ascii.e2e.test.ts',
      'apps/daemon/test/bundle.e2e.test.ts',
      'apps/daemon/test/grading-worker.e2e.test.ts',
      'apps/daemon/test/hub-budget-stops.e2e.test.ts',
      'apps/daemon/test/hub-poe1.e2e.test.ts',
      'apps/daemon/test/hub-session-refused.e2e.test.ts',
      'apps/daemon/test/hub.e2e.test.ts',
      'apps/daemon/test/import-session.e2e.test.ts',
      'apps/daemon/test/first-use.e2e.test.ts',
      'apps/daemon/test/launcher-page.e2e.test.ts',
      'apps/daemon/test/plugins.e2e.test.ts',
      'apps/daemon/test/poe1-price.e2e.test.ts',
      'apps/daemon/test/second-daemon.e2e.test.ts',
      'apps/daemon/test/shutdown.test.ts',
      'apps/daemon/test/start.test.ts',
      'apps/daemon/test/two-stores.e2e.test.ts',
      'apps/daemon/test/vision-pictures.e2e.test.ts',
      'apps/daemon/test/workers-poe1.e2e.test.ts',
    ],
  },
  {
    program: 'tools',
    shows:
      "another program's own answer: git, cargo, tsc, eslint, esbuild, vitest or a child of ours",
    files: [
      'apps/overlay/build/running-daemon.e2e.test.ts',
      'apps/overlay/src/main/launcher/supervisor-recover.e2e.test.ts',
      'packages/config/fitness/browser-ext-roots.test.ts',
      'packages/config/fitness/every-route-has-schema.test.ts',
      'packages/config/fitness/standard-matches-config.test.ts',
      'packages/config/fitness/store-api-contract-types.test.ts',
      'packages/config/testing/budget-reporter.test.ts',
      'packages/game-data/build/ensure-apt-bundle.test.ts',
      'packages/price-panel/src/package-shape.test.ts',
      'packages/store/src/lock.e2e.test.ts',
      'packages/workers/src/child.e2e.test.ts',
      'scripts/gate-cargo.test.ts',
      'scripts/gate-static.test.ts',
      'scripts/gate.test.ts',
      'scripts/landing-check.test.ts',
      'scripts/touched.test.ts',
    ],
  },
] as const satisfies readonly RealProgram[];

/** TS-TEST-24: each test file of the e2e layer that no group lists, and each listed file that is none any more. `layerOf` reads a file's `@layer`. */
export const unlistedPrograms = (
  tests: readonly SourceFile[],
  listed: readonly RealProgram[],
  layerOf: (text: string) => string | undefined,
): readonly string[] => {
  const real = tests.filter(({ text }) => layerOf(text) === 'e2e').map(({ path }) => path);
  const named = listed.flatMap(({ files }) => files);
  return [
    ...listed
      .filter(({ shows }) => shows.trim() === '')
      .map(
        ({ program }) =>
          `TS-TEST-24: the group ${program} says nothing of what only the real program shows. Fix: say it in \`shows\`, or make its files unit tests`,
      ),
    ...real
      .filter((path) => !named.includes(path))
      .map(
        (path) =>
          `TS-TEST-24: ${path} starts a real program. Fix: write a unit test, with plain values in and out; or, when only the real program can show it, add the file to the group of REAL_PROGRAMS (packages/config/fitness/real-programs.ts) whose \`shows\` says what`,
      ),
    ...named
      .filter((path, at) => !real.includes(path) || named.indexOf(path) !== at)
      .map(
        (path) =>
          `TS-TEST-24: REAL_PROGRAMS lists ${path}, which is no e2e test any more or stands there twice. Fix: delete the line`,
      ),
  ];
};
