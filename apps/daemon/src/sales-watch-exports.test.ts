// @layer unit. S12c Task 10: the trade and store barrels name the history call and the sales-watch store types.
import type { LeagueId, ListingId, Result } from '@exile-workbench/contracts';
import type {
  LedgerRow,
  SaleRow,
  SalesCursor,
  SalesWatchPeer,
  SalesWatchStore,
  SalesWrite,
  SalesWriteResult,
  Sold,
  SoldStamp,
  StoreReadError,
} from '@exile-workbench/store';
import {
  createTrade2Client,
  type HistoryError,
  type HistoryInput,
  type HistoryResult,
  type Trade2Client,
} from '@exile-workbench/trade';
import { describe, expect, expectTypeOf, it } from 'vitest';

describe('sales-watch exports', () => {
  it('the trade barrel names HistoryInput, HistoryResult and HistoryError and the store barrel SalesWatchStore, SalesWrite, LedgerRow, SoldStamp, SaleRow, SalesCursor, Sold and SalesWatchPeer', () => {
    expect(typeof createTrade2Client).toBe('function');
    expectTypeOf<Trade2Client['history']>().toEqualTypeOf<
      (input: HistoryInput) => Promise<HistoryResult>
    >();
    expectTypeOf<HistoryInput['league']>().toEqualTypeOf<string>();
    expectTypeOf<Extract<HistoryError, { kind: 'shape' }>['detail']>().toEqualTypeOf<string>();
    expectTypeOf<SalesWatchStore['record']>().parameter(0).toEqualTypeOf<SalesWrite>();
    expectTypeOf<SalesWrite['rows']>().toEqualTypeOf<readonly LedgerRow[]>();
    expectTypeOf<SalesWriteResult>().toEqualTypeOf<{
      readonly inserted: number;
      readonly stamped: number;
    }>();
    expectTypeOf<ReturnType<SalesWatchStore['newestStamps']>>().toEqualTypeOf<
      Result<readonly SoldStamp[], StoreReadError>
    >();
    expectTypeOf<SalesWatchStore['salesPage']>().parameter(1).toEqualTypeOf<SalesCursor | null>();
    expectTypeOf<SaleRow['listingId']>().toEqualTypeOf<ListingId>();
    expectTypeOf<ReturnType<SalesWatchPeer['soldMap']>>().toEqualTypeOf<
      Result<ReadonlyMap<ListingId, Sold>, StoreReadError>
    >();
    expectTypeOf<SalesWatchPeer['soldOf']>().parameter(0).toEqualTypeOf<LeagueId>();
  });
});
