// @layer unit. S15c Task 2: the economy family reaches the daemon through the contracts barrel.
import {
  EconomyAnswerSchema,
  EconomyQuerySchema,
  type EconomyAnswer,
  type EconomyCategory,
  type EconomyQuery,
  type EconomyRow,
  type EconomySort,
} from '@exile-workbench/contracts';
import { describe, expect, expectTypeOf, it } from 'vitest';

describe('economy exports', () => {
  it('the contracts barrel names EconomyQuerySchema, EconomyAnswerSchema and the five economy types', () => {
    expect(EconomyQuerySchema.parse({})).toEqual({
      sort: 'chaos',
      dir: 'desc',
      limit: 500,
      offset: 0,
      minChaos: 0,
    });
    expect(EconomyAnswerSchema.safeParse({ ok: true }).success).toBe(false);
    expectTypeOf<EconomySort>().toEqualTypeOf<'name' | 'category' | 'chaos' | 'last7'>();
    expectTypeOf<EconomyQuery['sort']>().toEqualTypeOf<EconomySort>();
    expectTypeOf<EconomyAnswer['rows']>().toEqualTypeOf<readonly EconomyRow[]>();
    expectTypeOf<EconomyAnswer['categories']>().toEqualTypeOf<readonly EconomyCategory[]>();
  });
});
