// @layer unit. S13a Task 16: the liquidity names resolve from the package entry, imported by package name as the daemon
// tasks import them.
import { describe, expect, expectTypeOf, it } from 'vitest';
import { UnconsumedRunsSchema } from '@exile-workbench/store';
import type {
  LearnFailure,
  LearnRun,
  LiquidityStore,
  StoreLearner,
  UnconsumedRun,
} from '@exile-workbench/store';

describe('store exports liquidity', () => {
  it('the types LiquidityStore, LearnRun, LearnFailure, StoreLearner, UnconsumedRun and the value UnconsumedRunsSchema resolve from the package entry', () => {
    expect(UnconsumedRunsSchema.safeParse([]).success).toBe(true);
    expectTypeOf<LiquidityStore['learn']>().parameter(0).toEqualTypeOf<LearnRun>();
    expectTypeOf<LearnFailure['kind']>().toEqualTypeOf<'op' | 'retry'>();
    expectTypeOf<StoreLearner['keyOf']>().returns.toEqualTypeOf<string | null>();
    expectTypeOf<UnconsumedRun['rungs']>().toEqualTypeOf<string | null>();
  });
});
