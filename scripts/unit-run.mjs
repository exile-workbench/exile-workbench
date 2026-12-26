// pnpm test:unit: every unit test. The projects whose files share workers first, then by name the files that share none (a page, unit-files.mjs):
// their projects hold the module and e2e files too. Arguments go to both runs. Exit 0 green, 1 red, 2 did not run. Exports unitRun.
import { resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { classifyExit, endedByThrow, print, runVitest, verdictLine } from './gate.mjs';
import { giveWay } from './lib/processors.mjs';
import { apartUnitFiles } from './unit-files.mjs';

const PROJECTS = Object.freeze([
  'overlay-vue-unit',
  'hub-vue-unit',
  'browser-ext',
  'browser-ext-dom',
]);
const TESTS = Object.freeze(['{apps,packages,tools}/*/**/*.test.ts', 'scripts/**/*.test.ts']);

/**
 * @param {{ readonly apart: readonly string[], readonly args: readonly string[], readonly say: (text: string) => void,
 *   readonly vitest: (args: readonly string[]) => Promise<import('./gate.mjs').Run> }} how
 * @returns {Promise<0 | 1 | 2>}
 */
export const unitRun = async ({ apart, args, say, vitest }) => {
  if (apart.length === 0) {
    say('unit: found no unit file with a page, the search is blind');
    return 2;
  }
  const statuses = [];
  for (const chosen of [PROJECTS.flatMap((name) => ['--project', name]), apart]) {
    const r = await vitest(['run', ...chosen, ...args]);
    say([r.stdout, r.stderr, r.error ?? ''].join('\n').trimEnd());
    statuses.push(classifyExit(r, [1]));
  }
  if (statuses.every((status) => status === 'PASS')) {
    return 0;
  }
  return statuses.every((status) => status === 'PASS' || status === 'FAIL') ? 1 : 2;
};

const main = async () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const apart = apartUnitFiles(root, TESTS);
  print(
    `unit: ${PROJECTS.join(', ')}, then ${String(apart.length)} files with a worker of their own`,
  );
  const code = await unitRun({
    ...{ apart, args: process.argv.slice(2), say: print },
    vitest: async (args) => runVitest(args, root),
  });
  print(verdictLine('unit', code));
  return code;
};

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  giveWay();
  process.exitCode = await main().catch((/** @type {unknown} */ error) =>
    endedByThrow('unit', error),
  );
}
