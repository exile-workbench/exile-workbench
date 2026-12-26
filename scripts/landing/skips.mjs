// The tests a whole run may leave skipped (ADR-0008). A skipped test proves nothing, so a file with a skip
// and no line here is "did not run". Exports STAYS_ON_PC, leftToPc, skipLeg.

/** @typedef {import('../gate.mjs').Leg} Leg */
/** @typedef {import('../gate.mjs').VitestRun} VitestRun */

const PRIVATE = 'reads a private recording that is on no clean checkout';

/** Each file with a skip on this machine's clean checkout, and what its tests wait for. @type {Readonly<Record<string, string>>} */
const EXPECTED_SKIPS = Object.freeze({
  'apps/overlay/sim/poe1-sim.e2e.test.ts': 'runs with EW_SIM=1 alone: it opens windows',
  'apps/overlay/sim/sim.e2e.test.ts': 'runs with EW_SIM=1 alone: it opens windows',
  'apps/daemon/src/modules/liquidity/rebuild.module.test.ts': 'its heap test needs --expose-gc',
  'apps/daemon/test/vision-pictures.e2e.test.ts': PRIVATE,
  'packages/contracts/src/trade2/history-private.test.ts': PRIVATE,
  'packages/trade/src/client/poe1-history-shape.test.ts': PRIVATE,
});

/**
 * The files whose tests need what only the user's PC has, and skip themselves by a check of it: the full run elsewhere names them in its
 * result, and they run on a desktop before an install.
 * @type {Readonly<Record<string, string>>} @public
 */
export const STAYS_ON_PC = Object.freeze({
  'apps/overlay/src/adapters/open-windows.test.ts':
    'reads the windows of a desktop, and a service session has none',
});

/** The files these runs left to the PC. @param {readonly VitestRun[]} runs @returns {readonly string[]} @public */
export const leftToPc = (runs) =>
  runs.flatMap((r) => r.skips.map(({ file }) => file)).filter((f) => Object.hasOwn(STAYS_ON_PC, f));

/**
 * The skips of all runs as one leg: their count, then each file with its reason. A skip in a file with no reason, or one the
 * reporter named no file for, is "did not run".
 * @param {readonly VitestRun[]} runs @returns {Leg}
 */
export const skipLeg = (runs) => {
  const total = runs.reduce((sum, r) => sum + r.skipped, 0);
  const skips = runs.flatMap((r) => r.skips);
  const unnamed = total - skips.reduce((sum, s) => sum + s.tests, 0);
  const reasons = new Map([
    ...Object.entries(EXPECTED_SKIPS),
    ...Object.entries(STAYS_ON_PC).map(
      ([file, why]) => /** @type {const} */ ([file, `stays on the PC: ${why}`]),
    ),
  ]);
  const lines = skips.map(
    ({ file, tests }) =>
      `${file}: ${String(tests)} skipped, ${reasons.get(file) ?? 'no reason is known for it. Fix: run it, or name its reason in EXPECTED_SKIPS'}`,
  );
  return {
    leg: 'skips',
    status: unnamed === 0 && skips.every(({ file }) => reasons.has(file)) ? 'PASS' : 'DID-NOT-RUN',
    ms: 0,
    detail: [
      `${String(total)} tests skipped`,
      ...lines,
      ...(unnamed === 0 ? [] : [`${String(unnamed)} of them in no file the reporter named`]),
    ],
  };
};
