// @layer unit. S1 R20: bank-m1 passes BankStatus strict, and an unknown family, 51 incidents, a missing traceId and an unknown guard verdict fail at their paths.
import { describe, expect, it } from 'vitest';
import {
  bankFamilyStatusCase,
  bankIncidentV1Case,
  bankStatusCase,
} from '../../fixtures/bank.cases.ts';
import { runCase, type SchemaCase } from '../../fixtures/mutate.ts';

const verdicts = (schemaCase: SchemaCase): Record<string, boolean> =>
  Object.fromEntries(runCase(schemaCase).map((row) => [`${row.row}:${row.label}`, row.passed]));

describe('bank status', () => {
  it('bank-m1 passes and a family key outside Family, 51 incidents, incidents oldest first, an incident without traceId and a guard verdict not-checked each fail', () => {
    expect(verdicts(bankStatusCase)).toEqual({
      'fixture:bank-m1': true,
      'mutation:family trade': true,
      'mutation:51 incidents': true,
      'mutation:incidents oldest first': true,
      'mutation:incident without traceId': true,
      'mutation:guard not-checked': true,
    });
  });

  it('a bank-m1 family and incident pass alone and their mutations fail at their paths', () => {
    expect({ ...verdicts(bankFamilyStatusCase), ...verdicts(bankIncidentV1Case) }).toEqual({
      'fixture:bank-m1 search': true,
      'mutation:window without rule': true,
      'mutation:spend 1.5': true,
      'fixture:bank-m1 incident': true,
      'mutation:kind 500': true,
      'mutation:family trade': true,
    });
  });
});
