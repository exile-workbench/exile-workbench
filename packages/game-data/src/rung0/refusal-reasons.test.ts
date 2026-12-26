// @layer unit. S19 R9, AC10: buildInput's refusal reasons stay the M1 set, unidentified-rare included, each one of S1's PriceRefusalReason.
import { PriceRefusalReasonSchema, type PriceRefusalReason } from '@exile-workbench/contracts';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { ItemRefusal } from './refusals.ts';

// The M1 set of X36's ItemRefusal reasons; S19 adds none and keeps unidentified-rare for the old fixtures.
const M1_REASONS = [
  'not-advanced',
  'not-ported',
  'not-tradeable',
  'line-not-read',
  'unmapped-lines',
  'no-trade-id',
  'unidentified-rare',
  'bad-request',
] as const;

describe('refusal reasons', () => {
  it('ItemRefusal reason is the M1 union with unidentified-rare and every reason is a PriceRefusalReason', () => {
    expectTypeOf<ItemRefusal['reason']>().toEqualTypeOf<(typeof M1_REASONS)[number]>();
    expectTypeOf<ItemRefusal['reason']>().toExtend<PriceRefusalReason>();
    expect(M1_REASONS.filter((r) => !PriceRefusalReasonSchema.safeParse(r).success)).toEqual([]);
  });
});
