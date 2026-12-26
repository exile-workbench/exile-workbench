// @layer module. S30 R9: the PoE1 rule folder is poe1 under PoE2's, in the bundle and in a source run.
// eslint-disable-next-line no-restricted-imports -- the source run's PoE1 rule folder must exist on disk (S30 R9)
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gradingWorkerPaths, rulesOf } from './worker-paths.ts';

describe('rulesOf', () => {
  it('poe2 is the rules path as today, and poe1 is <rules>\\poe1 in the bundle and docs/grading/poe1 in a source run', () => {
    const bundle = gradingWorkerPaths({ built: true, binDir: 'C:\\ew\\bin' });
    expect(rulesOf(bundle, 'poe2')).toBe('C:\\ew\\bin\\grading');
    expect(rulesOf(bundle, 'poe1')).toBe('C:\\ew\\bin\\grading\\poe1');

    const source = gradingWorkerPaths({ built: false, binDir: 'unused' });
    expect(rulesOf(source, 'poe2')).toBe(source.rules);
    const poe1 = rulesOf(source, 'poe1');
    expect(poe1.endsWith(join('docs', 'grading', 'poe1'))).toBe(true);
    expect(existsSync(join(poe1, 'rules.lock.json'))).toBe(true);
  });
});
