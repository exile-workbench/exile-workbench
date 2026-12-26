// @layer budget
// S46 D-S46-2: the fs adapter's process read on the real tasklist. It holds the adapter's own limit of 10 s, which a crowd of test
// workers passed (24.12.2026), so it runs with the measured tests, alone on the machine.
import { basename } from 'node:path';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { createFsAdapter } from '../../src/adapters/fs.ts';

const PROCESS_READ_MS = loadScaledMs(10_000);

describe('fs adapter: the process read (S46 D-S46-2)', () => {
  // Each read is one tasklist child (about 0.8 s on the user's PC): two reads, under a load-scaled bound (TS-TEST-23).
  it(
    "finds this test's own node image in another letter case beside a name nothing runs, and no process of that name alone",
    async () => {
      const fs = createFsAdapter();
      const node = basename(process.execPath);

      const answers = [
        await fs.processRunning(['ew-no-such-image-0.exe', node.toUpperCase()]),
        await fs.processRunning(['ew-no-such-image-0.exe']),
      ];

      expect(answers).toEqual([true, false]);
    },
    PROCESS_READ_MS,
  );
});
