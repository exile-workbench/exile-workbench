// @layer unit. S15b R1 / AC1: sell/sales.json parses with SalesAnswerSchema, and a row without stamped or with an unknown member is refused at its path.
import { describe, expect, it } from 'vitest';
import { salesAnswerCase, salesRowCase } from '../../fixtures/sell.cases.ts';
import { runCase, type SchemaCase } from '../../fixtures/mutate.ts';

const verdicts = (schemaCase: SchemaCase): Record<string, boolean> =>
  Object.fromEntries(runCase(schemaCase).map((row) => [`${row.row}:${row.label}`, row.passed]));

describe('sales contract', () => {
  it('sales.json parses, a row without stamped fails and a row with an unknown member fails', () => {
    expect(verdicts(salesAnswerCase)).toEqual({
      'fixture:sales': true,
      'mutation:ok false': true,
      'mutation:delete next': true,
      'mutation:delete rows.0.stamped': true,
      'mutation:rows.1.extra 1': true,
      'mutation:extra 1': true,
    });
    expect(verdicts(salesRowCase)).toEqual({
      'fixture:stamped': true,
      'fixture:ledger': true,
      'mutation:delete stamped': true,
      'mutation:extra 1': true,
      'mutation:ask.extra 1': true,
      'mutation:price.amount "3"': true,
      'mutation:listingId "not-an-id"': true,
      'mutation:delete rates': true,
    });
  });
});
