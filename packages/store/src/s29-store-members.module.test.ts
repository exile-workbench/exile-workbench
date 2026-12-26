// @layer module. S29 R5, R13: the assembled store's scanner and stash members write through the writer and read on the read connection.
import { describe, expect, it } from 'vitest';
import { LeagueIdSchema, ListingIdSchema, QueryIdSchema } from '@exile-workbench/contracts';
import { createTestStore } from '../testing/create-test-store.ts';
import { fullSchemaFolders } from '../testing/full-schema.ts';

const NOW = Date.UTC(2026, 10, 30, 12, 0, 0);
const LEAGUE = LeagueIdSchema.parse('Mercenaries');
const LISTING = ListingIdSchema.parse('a'.repeat(64));

const rigOf = () => {
  const t = createTestStore({ folders: fullSchemaFolders(), now: NOW });
  const run = async <T>(write: Promise<T>): Promise<T> => {
    await t.mono.advanceAsync(0);
    return write;
  };
  return { store: t.store, run };
};

const PICK = {
  league: LEAGUE,
  fromTs: 0,
  toTs: NOW,
  limit: 3,
  perQuery: 10,
  ownAccounts: [],
} as const;

describe('S29 store members', () => {
  it('a recorded scan run reads back through scanner.vanishes', async () => {
    const { store, run } = rigOf();
    const recorded = await run(
      store.scanner.record({
        scannedAtMs: NOW,
        league: LEAGUE,
        queryId: QueryIdSchema.parse('q1'),
        asked: 1,
        alive: 0,
        complete: true,
        vanished: [{ listingId: LISTING, lastSeenAtMs: 5, askAmount: 2, askCurrency: 'divine' }],
      }),
    );
    expect(recorded).toEqual({ ok: true, value: { runId: 1, vanished: 1 } });
    const read = store.scanner.vanishes(LEAGUE, 0);
    expect(read.ok && read.value.map((v) => [v.listingId, v.scanRunId])).toEqual([[LISTING, 1]]);
    expect(store.scanner.pick(PICK)).toEqual({ ok: true, value: [] });
  });

  it('a closed snapshot reads back through stash.snapshots', async () => {
    const { store, run } = rigOf();
    const opened = await run(store.stash.openSnapshot(LEAGUE, NOW));
    expect(opened).toEqual({ ok: true, value: 1 });
    await run(
      store.stash.closeSnapshot(1, {
        complete: true,
        totalChaos: 0,
        divineChaos: null,
        tabsWalked: 0,
        closedAtMs: NOW + 1,
        passAtMs: null,
      }),
    );
    const read = store.stash.snapshots(LEAGUE, null, 10);
    expect(read.ok && read.value.map((s) => [s.id, s.complete])).toEqual([[1, true]]);
  });

  it('a closed store refuses the writes and its reads answer Err store.read', async () => {
    const { store, run } = rigOf();
    await run(store.close());
    expect(await run(store.stash.openSnapshot(LEAGUE, NOW))).toMatchObject({
      ok: false,
      error: { code: 'store.write' },
    });
    const reads = [
      store.scanner.vanishes(LEAGUE, 0),
      store.scanner.pick(PICK),
      store.stash.tabs(LEAGUE),
      store.stash.snapshots(LEAGUE, null, 1),
      store.stash.items(1, null, 1),
      store.stash.newestComplete(LEAGUE),
    ];
    expect(reads.map((r) => !r.ok && r.error.code)).toEqual(reads.map(() => 'store.read'));
  });
});
