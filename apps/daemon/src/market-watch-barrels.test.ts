// @layer unit. S12b Task 16: the market-watch names of pricing and contracts reach the daemon by package name.
import { describe, expect, expectTypeOf, it } from 'vitest';
import { MyMarketAnswerSchema, type MyMarketAnswer } from '@exile-workbench/contracts';
import * as pricing from '@exile-workbench/pricing';
import type { NextCut, ReplayMiss, SourcePick, Verdict } from '@exile-workbench/pricing';

describe('market-watch barrels', () => {
  it('queueOf, pickSource, assembleReplay, sendReplay, vanishedOf, repriceVerdict, nextCut and deferredUntilOf resolve from @exile-workbench/pricing and MyMarketAnswerSchema from @exile-workbench/contracts', () => {
    const names = [
      'queueOf',
      'pickSource',
      'assembleReplay',
      'sendReplay',
      'vanishedOf',
      'repriceVerdict',
      'nextCut',
      'deferredUntilOf',
      'canonicalModVector',
      'inAskCurrency',
    ] as const;
    expect(names.map((name) => typeof pricing[name])).toEqual(names.map(() => 'function'));
    expect(pricing.REPRICE_WINDOW_MS).toBe(172_800_000);
    expect(MyMarketAnswerSchema.safeParse({ ok: true, league: 'Standard', rows: [] }).success).toBe(
      true,
    );
    expectTypeOf<Verdict['action']>().toEqualTypeOf<
      MyMarketAnswer['rows'][number]['verdict']['action']
    >();
    expectTypeOf<NextCut['due']>().toEqualTypeOf<boolean>();
    expectTypeOf<ReplayMiss['kind']>().toExtend<string>();
    expectTypeOf<SourcePick['kind']>().toEqualTypeOf<'replay' | 'cold-start'>();
  });
});
