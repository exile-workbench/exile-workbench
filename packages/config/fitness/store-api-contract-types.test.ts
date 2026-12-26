// @layer e2e. R20, TS-DATA-6: no export of the store index references a type declared in generated/db.generated.ts, read with the compiler API from the real store (a whole-program compile) and planted trees.
import { describe, expect, it } from 'vitest';
import { repoRoot, tree } from './cruise.ts';
import { generatedLeaks } from './store-api.ts';

const ENTRY = 'src/index.ts';

describe('fitness: the store API returns contracts types', () => {
  it('no export of the real store index reaches a generated row type', () => {
    const root = `${repoRoot()}packages/store`;

    // The entry must be read: an empty export list would pass for the wrong reason.
    expect(generatedLeaks(tree('store-api-leak'), ENTRY).length).toBeGreaterThan(0);
    expect(generatedLeaks(root, ENTRY)).toEqual([]);
    // The whole-program compile takes the time: the walk judges library types only by their type and alias arguments.
  }, 180_000);

  it('a re-exported row, a row inside a returned promise, a row in a parameter and a row under Readonly or Partial are each named', () => {
    expect(generatedLeaks(tree('store-api-leak'), ENTRY)).toEqual([
      'K01SelectFrom',
      'K02Picks',
      'ListingRow',
      'P01RepoMapped',
      'P02IndexSig',
      'PartialRow',
      'Reader',
      'ReadonlyRow',
      'S01ExtendsIterator',
      'S02ExtendsPromise',
      'S06Indexed',
      'readRows',
      's03FromEntries',
      's05Push',
    ]);
  });

  it('a row reached at depth 2 is named when the same type was first reached at the depth cut', () => {
    expect(generatedLeaks(tree('store-api-order'), ENTRY)).toEqual([
      'Poisoned',
      'Straight',
      'Swapped',
    ]);
  });

  it('a store index that imports a row inside its own code but exposes only contracts types passes', () => {
    expect(generatedLeaks(tree('store-api-clean'), ENTRY)).toEqual([]);
  });
});
