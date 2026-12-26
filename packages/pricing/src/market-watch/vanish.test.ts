// @layer unit. S12b R13, R15, AC15, AC16, AC18: a complete same-modVector replay names the source's strangers it no longer saw.
import { describe, expect, it } from 'vitest';
import { readFixture } from '@exile-workbench/config/testing';
import {
  CurrencyIdSchema,
  ListingIdSchema,
  parseJson,
  PriceRunSchema,
  type PriceRun,
} from '@exile-workbench/contracts';

const EXALTED = () => CurrencyIdSchema.parse('exalted');
import { canonicalModVector, vanishedOf } from './vanish.ts';

const ringOf = (): PriceRun => {
  const parsed = parseJson(
    readFixture('packages/contracts/fixtures/price/run-ring.json'),
    PriceRunSchema,
    'PriceRun',
  );
  if (!parsed.ok) {
    throw new Error('run-ring.json does not parse');
  }
  return parsed.value;
};

/** The ring run keeping only the listings X, Y and Z. */
const sourceOf = (): PriceRun => {
  const ring = ringOf();
  const [a, b, c] = ring.listings;
  if (a === undefined || b === undefined || c === undefined) {
    throw new Error('run-ring.json holds fewer than 3 listings');
  }
  return {
    ...ring,
    listings: [
      { ...a, id: ListingIdSchema.parse('X'), amount: 40, currency: EXALTED() },
      { ...b, id: ListingIdSchema.parse('Y') },
      {
        ...c,
        id: ListingIdSchema.parse('Z'),
        amount: 50,
        currency: EXALTED(),
        indexed: '2026-10-24T09:00:00Z',
      },
    ],
  };
};

const forty = (keep: readonly string[]): string[] => [
  ...keep,
  ...Array.from({ length: 40 - keep.length }, (_, i) => `other${String(i)}`),
];

describe('vanish diff', () => {
  it('kept X, Y, Z and a complete search of total 40 with 40 ids holding Y give X and Z with the source asks, chaos and indexed', () => {
    const source = sourceOf();
    const [x, , z] = source.listings;
    const drafts = vanishedOf({
      source,
      replay: source,
      search: { result: forty(['Y']), total: 40 },
      ownIds: new Set(),
    });
    expect(drafts).toEqual([
      {
        listingId: 'X',
        askAmount: 40,
        askCurrency: 'exalted',
        askChaos: x?.chaos,
        indexed: x?.indexed,
      },
      {
        listingId: 'Z',
        askAmount: 50,
        askCurrency: 'exalted',
        askChaos: z?.chaos,
        indexed: '2026-10-24T09:00:00Z',
      },
    ]);
  });

  it('total null, total 10000 with 100 ids and total above result length give no vanish', () => {
    const source = sourceOf();
    const of = (result: readonly string[], total: number | null): unknown =>
      vanishedOf({ source, replay: source, search: { result, total }, ownIds: new Set() });
    expect(of(forty(['Y']), null)).toEqual([]);
    expect(
      of(
        Array.from({ length: 100 }, (_, i) => `id${String(i)}`),
        10_000,
      ),
    ).toEqual([]);
    expect(of(forty(['Y']), 41)).toEqual([]);
  });

  it('modVectors differing in one stat min give no vanish', () => {
    const source = sourceOf();
    const [first, ...rest] = source.modVector;
    if (first === undefined) {
      throw new Error('run-ring.json holds no modVector');
    }
    const replay: PriceRun = {
      ...source,
      modVector: [{ ...first, min: (first.min ?? 0) + 1 }, ...rest],
    };
    expect(canonicalModVector(replay)).not.toBe(canonicalModVector(source));
    // The same entries in another order are the same vector.
    expect(canonicalModVector({ ...source, modVector: [...source.modVector].reverse() })).toBe(
      canonicalModVector(source),
    );
    expect(
      vanishedOf({
        source,
        replay,
        search: { result: forty(['Y']), total: 40 },
        ownIds: new Set(),
      }),
    ).toEqual([]);
  });

  it('a source id that is an own listing of the peer, gone or not, is never a vanish', () => {
    const source = sourceOf();
    const drafts = vanishedOf({
      source,
      replay: source,
      search: { result: forty(['Y']), total: 40 },
      ownIds: new Set(['X', 'Z']),
    });
    expect(drafts).toEqual([]);
  });
});
