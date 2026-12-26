// @layer unit. S13 R34, R35, AC31, AC34: the missing fill terms of a listing and the vote over a fetched page.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { loadFullLadderInputs } from '../testing/old-pricer/full-ladder-inputs.ts';
import { loadLadderPure } from '../testing/old-pricer/ladder-pure.ts';
import type { ListingLike, PseudoReader } from './listing-read.ts';
import { dominantMissing, fillFilterOf, missingIds, type FillFilter } from './vote.ts';

const FillSchema = z.array(z.unknown());
const SectionSchema = z.looseObject({
  pseudoIds: z.array(z.string()),
  missing: z.array(
    z.looseObject({
      name: z.string(),
      id: z.string(),
      fill: FillSchema,
      usePseudo: z.boolean(),
      expected: z.array(z.string()),
    }),
  ),
  dominant: z.array(
    z.looseObject({
      name: z.string(),
      ids: z.array(z.string()),
      fill: FillSchema,
      usePseudo: z.boolean(),
      expected: z.looseObject({
        id: z.string().nullable(),
        votes: z.record(z.string(), z.number()),
        basis: z.string(),
        abstained: z.number(),
      }),
    }),
  ),
});

const section = () =>
  SectionSchema.parse(loadLadderPure().sections.find((s) => s.section === 'countOracle'));

const listingOf = (id: string): ListingLike => loadFullLadderInputs().listings[id] ?? {};

/**
 * The old vectors' reader over PoE1 payloads that carry none of its folded totals: it folds the section's pseudo ids,
 * and no archived listing of these cases fed one of them.
 */
const vectorReader = (folds: readonly string[]): PseudoReader => ({
  folds: new Set(folds),
  totalOf: () => null,
  flips: () => false,
});

const listing = (item: unknown): ListingLike => ({ item });

describe('missing ids', () => {
  it('with a fractured roll of a stat filtered as explicit., a roll under min, a roll over max and an id absent from hashes, the missing ids are the last three', () => {
    const item = {
      explicitMods: [
        { hash: 'stat.fractured.stat_1', description: '+40 to maximum Life' },
        { hash: 'stat.explicit.stat_2', description: '+5% to Fire Resistance' },
        { hash: 'stat.explicit.stat_3', description: '+50 to Armour' },
      ],
      extended: {
        hashes: {
          fractured: [['fractured.stat_1', [0]]],
          explicit: [
            ['explicit.stat_2', [1]],
            ['explicit.stat_3', [2]],
          ],
        },
      },
    };
    const fill: FillFilter[] = [
      { id: 'explicit.stat_1', min: 30, max: null },
      { id: 'explicit.stat_2', min: 10, max: null },
      { id: 'explicit.stat_3', min: null, max: 40 },
      { id: 'explicit.stat_4', min: null, max: null },
    ];
    expect(missingIds(listing(item), fill, null)).toEqual([
      'explicit.stat_2',
      'explicit.stat_3',
      'explicit.stat_4',
    ]);
  });

  it('with a reader double folding a pseudo id, a listing whose folded total is absent or under min is missing it, one inside the bounds is not, and with no reader the same id is never missing', () => {
    const id = 'pseudo.pseudo_total_life';
    const fill: FillFilter[] = [{ id, min: 50, max: null }];
    const readerOf = (total: number | null): PseudoReader => ({
      folds: new Set([id]),
      totalOf: () => total,
      flips: () => false,
    });
    const bare = listing({ explicitMods: [] });
    expect(missingIds(bare, fill, readerOf(null))).toEqual([id]);
    expect(missingIds(bare, fill, readerOf(40))).toEqual([id]);
    expect(missingIds(bare, fill, readerOf(60))).toEqual([]);
    expect(missingIds(bare, fill, null)).toEqual([]);
  });
});

describe('vote', () => {
  it('every ladder-pure.json countOracle missing and vote case (exactly one term missing, the other side of the pair, present but rolled under the bound, an unreadable domain never missing, a max-only bound) answers its expected ids, votes, basis, abstained and winner', () => {
    const { pseudoIds, missing, dominant } = section();
    expect(missing.length).toBeGreaterThan(0);
    for (const c of missing) {
      const reader = c.usePseudo ? vectorReader(pseudoIds) : null;
      expect(missingIds(listingOf(c.id), c.fill.map(fillFilterOf), reader), c.name).toEqual(
        c.expected,
      );
    }
    expect(dominant.length).toBeGreaterThan(0);
    for (const c of dominant) {
      const reader = c.usePseudo ? vectorReader(pseudoIds) : null;
      const vote = dominantMissing(c.ids.map(listingOf), c.fill.map(fillFilterOf), reader);
      expect(
        { ...vote, basis: vote.basis ?? 'none', votes: Object.entries(vote.votes) },
        c.name,
      ).toEqual({ ...c.expected, votes: Object.entries(c.expected.votes) });
    }
  });
});
