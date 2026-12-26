// @layer module. S18 R2, AC1: the source run's worker entry and rule folder exist, the bundle's sit in binDir.
// eslint-disable-next-line no-restricted-imports -- AC1 checks the source-run paths exist on disk (S18 R2)
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gradingWorkerPaths } from './worker-paths.ts';

describe('gradingWorkerPaths', () => {
  it("a source run answers the existing worker/main.ts and the repo's docs/grading holding rules.lock.json, and a bundle answers binDir's grading-worker.mjs and grading", () => {
    const source = gradingWorkerPaths({ built: false, binDir: 'unused' });
    expect(source.entry.endsWith(join('grading', 'worker', 'main.ts'))).toBe(true);
    expect(existsSync(source.entry)).toBe(true);
    expect(existsSync(join(source.rules, 'rules.lock.json'))).toBe(true);
    expect(gradingWorkerPaths({ built: true, binDir: 'C:\\ew\\bin' })).toEqual({
      entry: 'C:\\ew\\bin\\grading-worker.mjs',
      rules: 'C:\\ew\\bin\\grading',
    });
  });
});
