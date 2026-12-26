// @layer unit. S1 R7 / AC7: the search body M1 sends carries status securable and sort price asc, at compile time and at parse time.
import { describe, expect, it } from 'vitest';
import { runCase } from '../../fixtures/mutate.ts';
import { trade2SearchBodyCase } from '../../fixtures/trade2-search.cases.ts';
import { parseWith } from '../common/parse.ts';
import { Trade2SearchBodySchema, type Trade2SearchBody } from './search-body.ts';
import { TradeStatusOptionSchema } from './status-option.ts';

describe('search body', () => {
  it('status option any fails to parse and fails to compile', () => {
    const securable: Trade2SearchBody = {
      query: { status: { option: 'securable' }, type: 'Jade Tiara' },
      sort: { price: 'asc' },
    };
    const any: Trade2SearchBody = {
      query: {
        // @ts-expect-error -- R7: a body M1 sends holds only status securable
        status: { option: 'any' },
        type: 'Jade Tiara',
      },
      sort: { price: 'asc' },
    };

    expect(parseWith(Trade2SearchBodySchema, 'Trade2SearchBody', securable)).toEqual({
      ok: true,
      value: securable,
    });
    expect(parseWith(Trade2SearchBodySchema, 'Trade2SearchBody', any)).toMatchObject({
      ok: false,
      error: { schema: 'Trade2SearchBody', issues: [{ path: ['query', 'status', 'option'] }] },
    });
  });

  it('the Trade2SearchBody case: the recorded and agent bodies parse and every mutation fails at its path', () => {
    const rows = runCase(trade2SearchBodyCase);
    expect(rows.filter((row) => !row.passed)).toEqual([]);
    expect(rows).toHaveLength(10);
  });

  it('TradeStatusOption holds the four trade2 options and no other', () => {
    const options = ['securable', 'available', 'online', 'any', 'bogus34f'].map(
      (option) => TradeStatusOptionSchema.safeParse(option).success,
    );
    expect(options).toEqual([true, true, true, true, false]);
  });
});
