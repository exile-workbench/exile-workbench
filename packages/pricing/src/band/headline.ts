// What a priced page's headline asks for, by the game's rule.
import type { Chaos } from '@exile-workbench/contracts';
import type { Summary } from './summarise.ts';

/** The band's low, or the second cheapest stranger ask, which is what a thing likely sells at. */
export type HeadlineRule = 'band-low' | 'second-cheapest';

/**
 * The headline of a page in chaos, null without a band. The second cheapest is picked over every priced stranger ask,
 * those the MAD filter rejected included: a cheap listing is an instant buyout, so a real offer. Never over the band's low.
 */
export const headlineAsk = (
  {
    band,
    kept,
    rejected,
  }: Pick<Summary, 'band'> & {
    readonly [K in 'kept' | 'rejected']: readonly { readonly chaos: Chaos }[];
  },
  rule: HeadlineRule,
): Chaos | null => {
  if (band === null || rule === 'band-low') {
    return band?.low ?? null;
  }
  const [, second = band.low] = [...kept, ...rejected]
    .map((ask) => ask.chaos)
    .sort((a, b) => a - b);
  return second < band.low ? second : band.low;
};
