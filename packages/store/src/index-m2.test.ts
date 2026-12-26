// @layer unit. The store's test seams are not on the package entry; tsc checks both lines.
import { describe, expect, it } from 'vitest';
import type { openReadOnly } from '@exile-workbench/store';
import type * as StoreEntry from '@exile-workbench/store';
describe('store exports m2', () => {
  it('the test seams stay off the package entry: HeavyRead is no export and openReadOnly takes no registry option (R35, tsc checks both)', () => {
    // @ts-expect-error -- HeavyRead is a store-internal type, not on the package entry.
    const takesRead = (read: StoreEntry.HeavyRead<unknown, unknown>): boolean => read === null;
    // @ts-expect-error -- the registry seam is no option of the public openReadOnly.
    const registry: Parameters<typeof openReadOnly>[0]['registry'] = undefined;

    expect([typeof takesRead, registry]).toEqual(['function', undefined]);
  });
});
