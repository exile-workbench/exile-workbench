// @layer unit. S4 Task 6 (R36 / AC41): excludeListingIds out of a search's ids, its total and every page.
import {
  ListingIdSchema,
  QueryIdSchema,
  type ListingId,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type { Trade2SearchResult } from '../types.ts';
import { excludeIds, excludePage } from './exclusions.ts';

const idOf = (id: string): ListingId => ListingIdSchema.parse(id);

const searchOf = (ids: readonly string[], total: number | null): Trade2SearchResult => ({
  answer: { id: QueryIdSchema.parse('Qabc123'), result: ids.map(idOf), total },
  body: '{}',
  archived: null,
  recordId: null,
});

const listingOf = (id: string): Trade2Listing => ({ id: idOf(id), listing: {}, item: {} });

describe('exclusions', () => {
  it("excludeListingIds naming 2 of a rung's 3 ids leaves a total of 1 and a page of 1", () => {
    const excluded = [idOf('b'), idOf('c')];
    const rung = excludeIds(searchOf(['a', 'b', 'c'], 3), excluded);
    expect(rung.answer.total).toBe(1);
    expect(rung.answer.result).toEqual(['a']);
    const page = excludePage(['a', 'b', 'c'].map(listingOf), excluded);
    expect(page.map((listing) => listing.id)).toEqual(['a']);
  });

  it('keeps an excluded id past the returned ids in the total, a null total null and never goes below 0', () => {
    expect(excludeIds(searchOf(['a', 'b'], 40), [idOf('z')]).answer.total).toBe(40);
    expect(excludeIds(searchOf(['a', 'b'], null), [idOf('a')]).answer.total).toBeNull();
    expect(excludeIds(searchOf(['a', 'b'], 1), [idOf('a'), idOf('b')]).answer.total).toBe(0);
  });

  it('answers the same search and page when nothing is excluded', () => {
    const search = searchOf(['a'], 1);
    expect(excludeIds(search, [])).toBe(search);
    expect(excludeIds(search, [idOf('z')])).toBe(search);
    const page = [listingOf('a')];
    expect(excludePage(page, [])).toBe(page);
  });
});
