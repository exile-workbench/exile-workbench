// @layer unit. S29 Task 7: the trade and store barrels name the stash call and the scanner and stash store types.
import type { LeagueId, Result, StashItemsAnswer } from '@exile-workbench/contracts';
import type {
  PickedQuery,
  ScannerStore,
  ScanRunWrite,
  ScanVanish,
  StashItemDraft,
  StashItemRow,
  StashSnapshotRow,
  StashStore,
  StashTabRow,
  StoreReadError,
} from '@exile-workbench/store';
import {
  createTradeClient,
  type ClientResult,
  type Poe1TradeClient,
  type StashInput,
  type StashResult,
} from '@exile-workbench/trade';
import { describe, expect, expectTypeOf, it } from 'vitest';

describe('S29 exports', () => {
  it('the trade barrel names StashInput and StashResult, the store barrel the scanner and stash types', () => {
    expect(typeof createTradeClient).toBe('function');
    expectTypeOf<Poe1TradeClient['stashTabs']>().toEqualTypeOf<
      (input: StashInput) => Promise<StashResult>
    >();
    expectTypeOf<StashResult>().toEqualTypeOf<ClientResult<StashItemsAnswer>>();
    expectTypeOf<ReturnType<ScannerStore['pick']>>().toEqualTypeOf<
      Result<readonly PickedQuery[], StoreReadError>
    >();
    expectTypeOf<ScannerStore['record']>().parameter(0).toEqualTypeOf<ScanRunWrite>();
    expectTypeOf<ReturnType<ScannerStore['vanishes']>>().toEqualTypeOf<
      Result<readonly ScanVanish[], StoreReadError>
    >();
    expectTypeOf<StashStore['tabs']>().parameter(0).toEqualTypeOf<LeagueId>();
    expectTypeOf<ReturnType<StashStore['tabs']>>().toEqualTypeOf<
      Result<readonly StashTabRow[], StoreReadError>
    >();
    expectTypeOf<ReturnType<StashStore['newestComplete']>>().toEqualTypeOf<
      Result<StashSnapshotRow | null, StoreReadError>
    >();
    expectTypeOf<Omit<StashItemRow, 'tabId' | 'unitChaos' | 'matchKind'>>().toEqualTypeOf<
      Omit<StashItemDraft, never>
    >();
  });
});
