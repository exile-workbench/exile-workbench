// Test support (S4 R13): whole runs over a pool of listings with rolls, each search answered by the mins it asks for.
import type { PriceRun, Trade2Listing } from '@exile-workbench/contracts';
import { z } from 'zod';
import type { StatFilter } from '../types.ts';
import { inputOf, listingOf } from './market.ts';
import { siteMarket } from './site-market.ts';
import { priced, runOf, statOf } from './sweep-run.ts';

type Pooled = { readonly listing: Trade2Listing; readonly rolls: readonly number[] };

/** `count` strangers' listings from `divine` up, a tenth apart, with the rolls of `stat 1`, `stat 2`, ... */
export const copies = (
  name: string,
  over: { readonly count: number; readonly divine: number; readonly rolls: readonly number[] },
): Pooled[] =>
  Array.from({ length: over.count }, (_, n) => ({
    listing: listingOf({
      id: `${name}${String(n)}`,
      amount: over.divine + n * 0.1,
      currency: 'divine',
      account: `${name}${String(n)}#1`,
      indexed: '2026-09-14T00:00:00Z',
    }),
    rolls: over.rolls,
  }));

export const rolled = (n: number, min: number): StatFilter => {
  const stat = statOf(n);
  return stat.roll === null ? stat : { ...stat, roll: { ...stat.roll, min } };
};

/** `stat 1` as a small whole roll, as game-data hands it: searched at itself, the game's own rounding beside it. */
export const heldRoll = (
  text: string,
  roll: { readonly min: number; readonly looseMin: number },
): StatFilter => {
  const stat = rolled(1, roll.min);
  return stat.roll === null ? stat : { ...stat, text, roll: { ...stat.roll, ...roll } };
};

const RowsSchema = z.looseObject({
  query: z.looseObject({
    stats: z.array(
      z.looseObject({
        filters: z.array(
          z.looseObject({
            id: z.string(),
            value: z.looseObject({ min: z.number().optional() }).optional(),
          }),
        ),
      }),
    ),
  }),
});

/** The min of `stat 1`, `stat 2`, ... in a body, -Infinity for a line it does not bound. */
const minsOf = (body: unknown, lines: number): number[] => {
  const filters = RowsSchema.parse(body).query.stats.flatMap((group) => group.filters);
  return Array.from(
    { length: lines },
    (_, n) =>
      filters.find(({ id }) => id === `explicit.stat_${String(n + 1)}`)?.value?.min ?? -Infinity,
  );
};

const amountOf = ({ listing }: Pooled): number => listing.listing.price?.amount ?? 0;

/** One run: the mins of each search it sent and what it answered. */
export const runOver = async (
  stats: readonly StatFilter[],
  pool: readonly Pooled[],
  limit: Pick<NonNullable<Parameters<typeof priced>[1]>, 'maxSearches' | 'priority'> = {},
): Promise<{ readonly searches: readonly (readonly number[])[]; readonly run: PriceRun }> => {
  const searches: number[][] = [];
  const market = siteMarket((body) => {
    const mins = minsOf(body, stats.length);
    searches.push(mins);
    return pool
      .filter(({ rolls }) => rolls.every((roll, n) => roll >= (mins[n] ?? 0)))
      .toSorted((a, b) => amountOf(a) - amountOf(b))
      .map(({ listing }) => listing);
  });
  return { run: runOf(await priced(market, { input: inputOf(stats), ...limit })), searches };
};
