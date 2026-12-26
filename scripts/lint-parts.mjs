// The whole tree's ESLint in parts that run side by side. A typed lint loads the types of each package it meets and ran in one process, 3 to 8 minutes of
// one core (24.12.2026); worker threads (--concurrency) would each load the types of every package. Exports lintParts, lintRunOf.
import { join } from 'node:path';

/** @typedef {import('./gate.mjs').Run} Run */

// By weight, 1.7 to 2.7 GB each (25.12.2026). A seventh part saved 5 s and took what they hold together past the 13.9 GB of five. A folder named by
// its inner part leaves the rest of it to the last part.
const PARTS = Object.freeze([
  Object.freeze(['apps/daemon/src']),
  Object.freeze(['packages/pob/src']),
  Object.freeze(['apps/overlay', 'apps/browser-ext', 'packages/ui', 'packages/price-panel']),
  Object.freeze(['packages/store', 'packages/trade', 'packages/pricing']),
  Object.freeze([
    'packages/contracts',
    'packages/config',
    'packages/game-data',
    'packages/pob/test',
  ]),
]);

/**
 * ESLint's arguments of each part. The last one is the root without the folders of the others, so a new folder is linted
 * with no change here, and no file twice. @param {string} root @param {(path: string) => boolean} exists @returns {readonly (readonly string[])[]}
 */
export const lintParts = (root, exists) => {
  const parts = PARTS.map((dirs) => dirs.filter((dir) => exists(join(root, dir)))).filter(
    (dirs) => dirs.length > 0,
  );
  const rest = parts.flat().flatMap((dir) => ['--ignore-pattern', `${dir}/**`]);
  return [...parts, ['.', ...rest]];
};

/**
 * The parts as one run: a part that did not run speaks for all, then the findings of every part, each cut to its share of
 * the `tail` lines the leg shows, so a long part hides no other.
 * @param {readonly Run[]} runs @param {{ readonly isLost: (r: Run) => boolean, readonly tail: number }} by @returns {Run}
 */
export const lintRunOf = (runs, { isLost, tail }) => {
  const lost = runs.find(isLost);
  if (lost !== undefined) {
    return lost;
  }
  const red = runs.filter((r) => r.code === 1);
  const share = Math.floor(tail / Math.max(1, red.length));
  const said = red.map((r) =>
    `${r.stdout}\n${r.stderr}`.trimEnd().split('\n').slice(-share).join('\n'),
  );
  return {
    code: red.length === 0 ? 0 : 1,
    signal: null,
    error: undefined,
    stdout: said.join('\n'),
    stderr: '',
  };
};
