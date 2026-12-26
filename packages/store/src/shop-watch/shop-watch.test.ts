// @layer unit. The shop-watch store's recordPoll (S12a R17) over a fake writer: the committed poll id, a refused op's error.
import { describe, expect, it } from 'vitest';
import { LeagueIdSchema, ListingIdSchema } from '@exile-workbench/contracts';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { fullSchemaDb } from '../../testing/full-schema.ts';
import type { SqlOp } from '../writer/ops.ts';
import type { Writer } from '../writer/writer.ts';
import { createShopWatchStore } from './shop-watch.ts';
import type { ShopPollWrite } from './types.ts';

const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');

const write = (): ShopPollWrite => ({
  poll: {
    ts: 1_000,
    league: LEAGUE,
    account: 'Placeholder#0001',
    total: 2,
    searched: 2,
    resolved: 0,
    seen: 2,
    searches: 1,
    fetches: 1,
    stopped: null,
    baseline: true,
    delisted: false,
    refusal: 'no previous complete enumeration to compare against',
    collapseTotal: null,
    collapsePolls: null,
    stamped: 0,
    added: 2,
    stockHash: 'h',
    evidence: '',
  },
  seenIds: [ListingIdSchema.parse('a1'), ListingIdSchema.parse('a2')],
  stamps: [],
});

describe('shop-watch store', () => {
  it('recordPoll answers the committed poll id and a refused op answers its StoreWriteError', async () => {
    const db = fullSchemaDb();
    const clocks = fakeStoreClocks(new FakeWallClock(1_000), new FakeMonoClock());
    const committing: Pick<Writer, 'submit'> = {
      submit: async (op: SqlOp) => {
        db.transaction(() => {
          op.run(db);
        })();
        return Promise.resolve({ ok: true, value: undefined });
      },
    };
    const store = createShopWatchStore({ writer: committing, readDb: db, clocks });
    expect(await store.recordPoll(write())).toEqual({
      ok: true,
      value: { pollId: 1, relisted: [] },
    });
    expect(await store.recordPoll(write())).toEqual({
      ok: true,
      value: { pollId: 2, relisted: [] },
    });

    const refusing: Pick<Writer, 'submit'> = {
      submit: async () =>
        Promise.resolve({ ok: false, error: { code: 'store.write', detail: 'SQLITE_FULL' } }),
    };
    const refused = createShopWatchStore({ writer: refusing, readDb: db, clocks });
    expect(await refused.recordPoll(write())).toEqual({
      ok: false,
      error: { code: 'store.write', detail: 'SQLITE_FULL' },
    });
    db.close();
  });
});
