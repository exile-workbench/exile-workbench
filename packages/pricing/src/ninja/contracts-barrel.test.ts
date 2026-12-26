// @layer unit. S8 Task 19: the ninja contracts the pricing tasks import resolve from the contracts barrel by package name.
import {
  NINJA_EXCHANGE_TYPES,
  NinjaExchangeOverviewSchema,
  NinjaExchangeTypeSchema,
  NinjaPassSchema,
  NinjaPriceTableSchema,
  type NinjaExchangeOverview,
  type NinjaExchangeType,
  type NinjaPass,
  type NinjaPriceTable,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

type Named = {
  readonly type: NinjaExchangeType;
  readonly overview: NinjaExchangeOverview | null;
  readonly pass: NinjaPass | null;
  readonly table: NinjaPriceTable | null;
};

describe('contracts barrel', () => {
  it('NINJA_EXCHANGE_TYPES, NinjaExchangeType, NinjaExchangeOverview, NinjaPass and NinjaPriceTable resolve from @exile-workbench/contracts and the tuple has 15 members, Currency first', () => {
    const named: Named = { type: 'Currency', overview: null, pass: null, table: null };
    expect(NINJA_EXCHANGE_TYPES).toHaveLength(15);
    expect(NINJA_EXCHANGE_TYPES[0]).toBe('Currency');
    expect(NinjaExchangeTypeSchema.safeParse(named.type).success).toBe(true);
    for (const schema of [
      NinjaExchangeTypeSchema,
      NinjaExchangeOverviewSchema,
      NinjaPassSchema,
      NinjaPriceTableSchema,
    ]) {
      expect(schema).toBeInstanceOf(z.ZodType);
    }
  });
});
