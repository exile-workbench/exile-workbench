// @layer unit. S4 R44a: the stopped page and its resend joined in the requested order.
import { ListingIdSchema, type ListingId } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { listingOf } from '../testing/market.ts';
import { mergePages } from './merge-pages.ts';

const ids = (...names: string[]): ListingId[] => names.map((name) => ListingIdSchema.parse(name));
const pageOf = (names: readonly ListingId[]) =>
  names.map((id) => listingOf({ id, amount: 1, currency: 'exalted' }));

describe('mergePages', () => {
  it('restores the order of the requested ids from two pages in any order', () => {
    const requested = ids('a', 'b', 'c', 'd');
    const merged = mergePages(requested, pageOf(ids('c', 'a')), pageOf(ids('d', 'b')));
    expect(merged.map((listing) => listing.id)).toEqual(requested);
  });

  it('skips an id neither page holds and ignores a listing nobody asked for', () => {
    const merged = mergePages(ids('a', 'b', 'c'), pageOf(ids('a')), pageOf(ids('c', 'z')));
    expect(merged.map((listing) => listing.id)).toEqual(ids('a', 'c'));
  });
});
