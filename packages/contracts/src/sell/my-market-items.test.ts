// @layer unit. S15b R3 / AC4: sell/my-market-items.json parses with one null item, and an entry with an unknown member is refused at its path.
import { describe, expect, it } from 'vitest';
import { itemSummaryCase, myMarketItemsAnswerCase } from '../../fixtures/sell.cases.ts';
import { runCase, type SchemaCase } from '../../fixtures/mutate.ts';

const verdicts = (schemaCase: SchemaCase): Record<string, boolean> =>
  Object.fromEntries(runCase(schemaCase).map((row) => [`${row.row}:${row.label}`, row.passed]));

describe('my market items contract', () => {
  it('my-market-items.json parses with one null item and an entry with an unknown member fails', () => {
    expect(verdicts(myMarketItemsAnswerCase)).toEqual({
      'fixture:items': true,
      'mutation:ok false': true,
      'mutation:items.1.extra 1': true,
      'mutation:delete items.0.item': true,
      'mutation:extra 1': true,
    });
    expect(verdicts(itemSummaryCase)).toEqual({
      'fixture:named': true,
      'mutation:delete sub': true,
      'mutation:mods.0 7': true,
      'mutation:extra 1': true,
    });
  });
});
