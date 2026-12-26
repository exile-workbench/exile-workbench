// @layer module. ADR-0008: the sequencer inside a real vitest: its order, a run that ends when a file is lost, and a shuffle that shuffles.
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import config from '../../../vitest.config.ts';
import { timesCache } from '../../../scripts/lib/file-times.mjs';
import { dropRepo, put, readBack, runChild, writeRepo } from './gate-fixture.ts';
import { loadScaledMs } from './index.ts';
import { LongestFirst } from './longest-first.ts';

const VITEST = fileURLToPath(new URL('../../../node_modules/vitest/vitest.mjs', import.meta.url));
const SEQUENCER = JSON.stringify(new URL('./longest-first.ts', import.meta.url).href);
const VITEST_NODE = JSON.stringify(import.meta.resolve('vitest/node'));
const RUN_MS = loadScaledMs(30_000);
const NAMES = ['a', 'b', 'c', 'd', 'e', 'f'] as const;
const LONGEST_FIRST = 'fedcba';
const LOSE_ONE = `import { BaseSequencer } from ${VITEST_NODE};
BaseSequencer.prototype.sort = async (files) => files.slice(1);
`;

const testFile = (name: string): string =>
  `import { appendFileSync } from 'node:fs';
import { expect, it } from 'vitest';
it('runs', () => { expect(1).toBe(1); appendFileSync('ran.txt', '${name}'); });
`;
const configFile = (before: string): string =>
  `${before}import { orderFor } from ${SEQUENCER};
export default { test: { include: ['*.test.mjs'], maxWorkers: 1, sequence: orderFor(process.argv) } };
`;

describe('the sequencer in a run', () => {
  let root = '';
  beforeEach(() => {
    root = writeRepo({
      ...Object.fromEntries(NAMES.map((name) => [`${name}.test.mjs`, testFile(name)])),
      'vitest.config.mjs': configFile(''),
    });
  });
  afterEach(() => {
    dropRepo(root);
  });

  /** One run after kept times by which `f` took longest: a run writes its own over them. */
  const run = async (...args: readonly string[]) => {
    const files = Object.fromEntries(
      NAMES.map((name, at) => [`${name}.test.mjs`, { failed: false, duration: at + 1 }]),
    );
    put(root, timesCache(''), JSON.stringify({ version: 1, projects: { '': { files } } }));
    put(root, 'ran.txt', '');
    // Loaded by node itself: vite would bundle the sequencer into the planted folder, which holds no vitest.
    const command = [VITEST, 'run', '--configLoader=native', ...args];
    const { code, out } = await runChild(process.execPath, command, root);
    return { code, out, ran: readBack(root, 'ran.txt') };
  };

  it('starts the longest file first', { timeout: RUN_MS }, async () => {
    const { code, out, ran } = await run();

    expect(code, out).toBe(0);
    expect(ran).toBe(LONGEST_FIRST);
  });

  it('leaves a shuffled run its own order, every file in it', { timeout: RUN_MS }, async () => {
    const { code, out, ran } = await run('--sequence.shuffle', '--sequence.seed=7');

    expect(code, out).toBe(0);
    expect(ran).not.toBe(LONGEST_FIRST);
    expect(ran).toHaveLength(NAMES.length);
    expect(new Set(ran)).toEqual(new Set(NAMES));
  });

  it('a file lost on the way to the order ends the run red', { timeout: RUN_MS }, async () => {
    put(root, 'vitest.config.mjs', configFile(LOSE_ONE));

    const { code, out, ran } = await run();

    expect(code, out).toBe(1);
    expect(out).toContain('holds 5 of 6 files');
    expect(ran).toBe('');
  });

  it("is the order of this repo's config", () => {
    expect(config.test?.sequence?.sequencer).toBe(LongestFirst);
  });
});
