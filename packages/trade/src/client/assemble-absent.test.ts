// @layer unit. S29 R4 (review W3): a missing id GGG answered null is told from one it did not answer at all.
import {
  ListingIdSchema,
  type ListingId,
  type Trade2FetchAnswer,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { assembleChunk } from './assemble.ts';

const idOf = (n: number): ListingId => ListingIdSchema.parse(n.toString(16).padStart(64, '0'));

const listing = (n: number): NonNullable<Trade2FetchAnswer['result'][number]> => ({
  id: idOf(n),
  listing: {},
  item: {},
});

const absentOf = (result: Trade2FetchAnswer['result']): readonly unknown[] => {
  const chunk = assembleChunk([idOf(1), idOf(2), idOf(3)], { result }, null);
  return [chunk.missing.length, chunk.absent];
};

describe('assemble absent', () => {
  it('a null per missing id leaves none absent, a missing id with no null is absent, a stray entry stands for no id', () => {
    expect(absentOf([listing(1), listing(2), listing(3)])).toEqual([0, 0]);
    expect(absentOf([listing(1), null, null])).toEqual([2, 0]);
    expect(absentOf([listing(1), null])).toEqual([2, 1]);
    expect(absentOf([])).toEqual([3, 3]);
    expect(absentOf([listing(1), listing(9), null])).toEqual([2, 1]);
    expect(absentOf([null, null, null, null])).toEqual([3, 0]);
  });
});
