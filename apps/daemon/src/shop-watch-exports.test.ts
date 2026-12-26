// @layer unit. The S12a barrel lines (plans README "Barrels inside one plan"): the rules version by its value, the types by expectTypeOf.
import { PRICING_RULES_VERSION } from '@exile-workbench/pricing';
import type {
  GoneKind,
  JudgeInputs,
  OwnAsk,
  OwnListing,
  RecordedPoll,
  ShopPollRow,
  ShopPollView,
  ShopPollWrite,
  ShopWatchPeer,
  ShopWatchStore,
} from '@exile-workbench/store';
import type { OwnShopPage, OwnShopSearchInput } from '@exile-workbench/trade';
import { describe, expect, expectTypeOf, it } from 'vitest';

describe('shop-watch exports', () => {
  it('PRICING_RULES_VERSION is 2 from @exile-workbench/pricing and the store and trade barrels name the S12a types', () => {
    expect(PRICING_RULES_VERSION).toBe(2);
    expectTypeOf<GoneKind>().toEqualTypeOf<'vanished' | 'delisted'>();
    expectTypeOf<OwnListing['ask']>().toEqualTypeOf<OwnAsk | null>();
    expectTypeOf<ShopPollRow['baseline']>().toEqualTypeOf<boolean>();
    expectTypeOf<ShopPollView['refusal']>().toEqualTypeOf<string | null>();
    expectTypeOf<ShopPollWrite['poll']>().toEqualTypeOf<Omit<ShopPollRow, 'id'>>();
    expectTypeOf<JudgeInputs['lastObserved']>().toEqualTypeOf<number | null>();
    expectTypeOf<RecordedPoll['pollId']>().toEqualTypeOf<number>();
    expectTypeOf<ShopWatchPeer['account']>().toEqualTypeOf<() => string | null>();
    expectTypeOf<ShopWatchStore>().toHaveProperty('recordPoll');
    expectTypeOf<OwnShopPage['kind']>().toEqualTypeOf<'first' | 'after' | 'tail'>();
    expectTypeOf<OwnShopSearchInput['account']>().toEqualTypeOf<string>();
  });
});
