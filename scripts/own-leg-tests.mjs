// The test files with their own gate leg (budget S7 R16, native S9 R47): the vitest projects that hold them and
// the one predicate the gate's main-run filters use. Exports BUDGET_PROJECT, OWN_LEG_PROJECTS, OWN_LEG_GLOBS, isOwnLegTest.
import { NATIVE_TESTS } from './cargo-legs.mjs';

const BUDGET_SUFFIX = '.budget.test.ts';

/** The budget files' project: no main run takes it, as they measure the daemon and share the machine with nothing. @public */
export const BUDGET_PROJECT = 'own-legs';

/** Each project of the config with its include. The native one joins the main run of the daily full run (full-legs.mjs). @type {Readonly<Record<string, readonly string[]>>} */
export const OWN_LEG_PROJECTS = Object.freeze({
  [BUDGET_PROJECT]: Object.freeze([`**/*${BUDGET_SUFFIX}`]),
  'native-tests': NATIVE_TESTS,
});

/** All of their globs: the overlay-vue project's exclude. */
export const OWN_LEG_GLOBS = Object.freeze(Object.values(OWN_LEG_PROJECTS).flat());

/** A repo-relative test path that runs in its own leg, never in the main run. @param {string} file */
export const isOwnLegTest = (file) => {
  const f = file.replaceAll('\\', '/');
  return f.endsWith(BUDGET_SUFFIX) || NATIVE_TESTS.includes(f);
};
