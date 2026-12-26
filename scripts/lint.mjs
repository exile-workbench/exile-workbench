// pnpm lint: ESLint over the whole tree in the parts the gate runs (lint-parts.mjs), as many side by side as the free memory holds. One process
// for all of it needs more than node's default heap. Exit 0 clean, 1 findings, 2 did not run. Exports lintTree.
import { resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { REAL_DISK } from './cargo-legs.mjs';
import { didNotLint, endedByThrow, HERE, print, runEslint, tailOf, verdictLine } from './gate.mjs';
import { atMost } from './lib/at-most.mjs';
import { freeWorkers, giveWay } from './lib/processors.mjs';
import { lintParts, lintRunOf } from './lint-parts.mjs';

// The largest part holds 2.7 GB (lint-parts.mjs).
const PART_BYTES = 3_000_000_000;
// A hang guard: on four old threads a part takes minutes.
const PART_LIMIT_MS = 1_800_000;

/**
 * @param {string} root
 * @param {{ readonly workers: number, readonly lint: (args: readonly string[]) => Promise<import('./gate.mjs').Run>, readonly exists?: (path: string) => boolean }} how
 * @returns {Promise<{ readonly code: 0 | 1 | 2, readonly said: string }>}
 */
export const lintTree = async (root, { workers, lint, exists = REAL_DISK.exists }) => {
  const runs = await atMost(workers, lintParts(root, exists), lint);
  const r = lintRunOf(runs, { isLost: didNotLint, tail: Infinity });
  if (didNotLint(r)) {
    return { code: 2, said: tailOf(r).join('\n') };
  }
  return { code: r.code === 0 ? 0 : 1, said: r.stdout };
};

const main = async () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const { workers, line } = freeWorkers(HERE.env, { workerBytes: PART_BYTES });
  print(`lint: ${line}`);
  const { code, said } = await lintTree(root, {
    workers,
    lint: async (args) => runEslint(args, { cwd: root, limitMs: PART_LIMIT_MS }),
  });
  if (said !== '') {
    print(said);
  }
  print(verdictLine('lint', code));
  return code;
};

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  giveWay();
  process.exitCode = await main().catch((/** @type {unknown} */ error) =>
    endedByThrow('lint', error),
  );
}
