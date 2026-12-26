// @layer unit. S12b Task 6: the Store's marketWatch member and the widened pricing member, and the market-watch types from the package entry.
import { describe, expect, expectTypeOf, it } from 'vitest';
import type {
  CheckRow,
  MarketWatchStore,
  PassDraft,
  QueueView,
  Store,
} from '@exile-workbench/store';
import { createTestStore } from '@exile-workbench/store/testing';
import { fullSchemaFolders } from '../testing/full-schema.ts';

describe('store index s12b', () => {
  it('createTestStore answers marketWatch with queueView, defer and passTail, pricing with checksByIds and recordMarketWatchRun, and the barrel exports MarketWatchStore, QueueView, PassDraft and CheckRow', async () => {
    const { store } = createTestStore({ folders: fullSchemaFolders() });

    expect(Object.keys(store.marketWatch)).toEqual(['queueView', 'defer', 'passTail']);
    expect(typeof store.pricing.checksByIds).toBe('function');
    expect(typeof store.pricing.recordMarketWatchRun).toBe('function');
    expect(store.pricing.checksByIds([1])).toEqual({ ok: true, value: [] });

    expectTypeOf<Store['marketWatch']>().toEqualTypeOf<MarketWatchStore>();
    expectTypeOf<ReturnType<MarketWatchStore['queueView']>>().toExtend<
      { ok: true; value: QueueView } | { ok: false }
    >();
    expectTypeOf<Parameters<MarketWatchStore['passTail']>[0]>().toEqualTypeOf<PassDraft>();
    expectTypeOf<CheckRow['answer']>().toEqualTypeOf<string | null>();
    await store.close();
  });
});
