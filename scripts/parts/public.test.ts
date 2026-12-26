// @layer budget (one case over throwaway git repositories: the seam is git's own fetch of a single commit).
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { makeFakeVendor, tempFolders } from '../../apps/overlay/build/fake-vendor.ts';
import { loadScaledMs } from '../../packages/config/testing/index.ts';
import { Refused } from './list.mjs';
import { refuseUnfetchable } from './public.mjs';

const folders = tempFolders('ew-parts-pins-');
afterAll(folders.removeAll);

describe('refuseUnfetchable', () => {
  it(
    'a pin its own address does not hold is refused by name, one it holds is not',
    async () => {
      const dir = folders.make();
      const url = join(dir, 'upstream');
      const pin = makeFakeVendor(url, { 'a.txt': 'a\n' });
      const only = makeFakeVendor(join(dir, 'here'), { 'a.txt': 'only on this disk\n' });

      await expect(
        refuseUnfetchable([{ path: 'vendor/a', url, pin }], folders.make()),
      ).resolves.toBeUndefined();
      const answer: unknown = await refuseUnfetchable(
        [{ path: 'vendor/a', url, pin: only }],
        folders.make(),
      ).catch((e: unknown) => e);

      expect(answer).toBeInstanceOf(Refused);
      expect(String(answer)).toContain(`vendor/a at ${only.slice(0, 12)}`);
    },
    loadScaledMs(20_000),
  );
});
