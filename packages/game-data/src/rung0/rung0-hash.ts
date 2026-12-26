// S6 R20, X37: the rung-0 hash, S5's `rung0_hash` and X22's single-flight key: rung0Hash.
import { createHash } from 'node:crypto';
import type { PricingInput } from '@exile-workbench/pricing';

const ordinal = (a: string, b: string): number => Number(a > b) - Number(a < b);

/** JSON with every object's keys in ordinal order; undefined members are left out as JSON.stringify does. */
const canonicalJson = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${value.map((entry: unknown) => canonicalJson(entry)).join(',')}]`;
  }
  if (typeof value === 'object' && value !== null) {
    const members = Object.keys(value)
      .toSorted(ordinal)
      .flatMap((key) => {
        const member: unknown = Reflect.get(value, key);
        return member === undefined ? [] : [`${JSON.stringify(key)}:${canonicalJson(member)}`];
      });
    return `{${members.join(',')}}`;
  }
  return JSON.stringify(value);
};

/**
 * Lower-case hex sha256 of the canonical JSON of `{ v: 1, league, mode, filters, stats, trade, exchange }`; an exchange
 * input hashes with `stats: []`. A PoE1 input adds its APT filters (`apt`, D-S23X-28): two PoE1 items whose S4 filters
 * agree may search differently. A PoE2 input has none, so its hash is unchanged. A partial copy
 * adds the warnings of the lines its price ignores; none leaves every other hash unchanged.
 */
export const rung0Hash = (input: PricingInput, ignored: readonly string[] = []): string =>
  createHash('sha256')
    .update(
      canonicalJson({
        v: 1,
        league: input.league,
        mode: input.mode,
        filters: input.filters,
        stats: input.mode === 'exchange' ? [] : input.stats,
        trade: input.trade,
        exchange: input.exchange,
        apt: input.aptFilters,
        ignored: ignored.length === 0 ? undefined : ignored,
      }),
      'utf8',
    )
    .digest('hex');
