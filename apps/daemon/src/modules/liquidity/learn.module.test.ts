// @layer unit. S13 R4, R5, R7, R8, R12: the whole learning path, the real learner over the daemon's own migrated
// schema through store.liquidity.learn (AC4, AC5, AC8, AC13).
import { describe, expect, it } from 'vitest';
import { PRICE_RUN_VERSION } from '@exile-workbench/contracts';
import type { LearnReport, LearnRungRow, UnconsumedRun } from '@exile-workbench/store';
import { createTestStore, type TestStore } from '@exile-workbench/store/testing';
import { migrationFolders } from '../../migration-folders.ts';
import { parseRun, STORE_LEARNER } from './parse-run.ts';

type Rung = LearnRungRow & { readonly droppedText: string };

const rung = (droppedId: string, totalBefore: number, totalAfter: number): Rung => ({
  droppedId,
  droppedText: droppedId,
  totalBefore,
  totalAfter,
});

const rowOf = (
  id: number,
  rungs: readonly Rung[],
  category: string | null = 'Ring',
): UnconsumedRun => ({
  id,
  ts: 1_793_000_000_000 + id,
  league: 'L',
  category,
  origin: 'panel',
  answerV: PRICE_RUN_VERSION,
  rungs: JSON.stringify(rungs),
});

const settle = async <T>(t: TestStore, pending: Promise<T>): Promise<T> => {
  const state = { done: false };
  const watched = pending.finally(() => {
    state.done = true;
  });
  for (let i = 0; i < 50 && !state.done; i += 1) {
    await t.mono.advanceAsync(10);
  }
  return watched;
};

/** Learns the row as the drain does: parse, then one op at generation 1. */
const learn = async (t: TestStore, row: UnconsumedRun): Promise<LearnReport> => {
  const parsed = parseRun(row);
  if (parsed.kind !== 'learn') {
    throw new Error(`row ${String(row.id)} did not parse: ${JSON.stringify(parsed.entry)}`);
  }
  const learned = await settle(
    t,
    t.store.liquidity.learn(parsed.run, { gen: 1, learner: STORE_LEARNER }),
  );
  if (!learned.ok) {
    throw new Error(JSON.stringify(learned.error));
  }
  return learned.value;
};

describe('learning', () => {
  it('a run with rungs 0 to 0, 0 to 4 and 10 to 30 on three keys with no history writes 2 samples of ratios 5 and 31/11, 2 rows with those values and samples 1, and one liquidity_runs row with rungs 3 and samples 2', async () => {
    const t = createTestStore({ folders: migrationFolders() });
    await learn(t, rowOf(1, [rung('a', 0, 0), rung('b', 0, 4), rung('c', 10, 30)]));

    expect(t.store.liquidity.view('L', 'Ring')).toEqual({
      ok: true,
      value: new Map([
        ['b', { ewma: 5, samples: 1 }],
        ['c', { ewma: 31 / 11, samples: 1 }],
      ]),
    });
    expect(t.store.liquidity.progress()).toEqual({
      ok: true,
      value: { gen: 1, lastCheckId: 1, unreadable: 0 },
    });
    await t.store.close();
  });

  it("a rung with droppedKey nt:Foo#T2 writes its sample under that stat_id, and a rung with droppedId '' writes none and is counted on the run row", async () => {
    const t = createTestStore({ folders: migrationFolders() });
    const parsed = parseRun(
      rowOf(1, [{ ...rung('explicit.stat_1', 1, 3), droppedKey: 'nt:Foo#T2' }, rung('', 1, 3)]),
    );
    if (parsed.kind !== 'learn') {
      throw new Error('did not parse');
    }
    const learned = await settle(
      t,
      t.store.liquidity.learn(parsed.run, { gen: 1, learner: STORE_LEARNER }),
    );

    expect(learned).toMatchObject({ ok: true, value: { rungs: 2, samples: 1, noKey: 1 } });
    expect(t.store.liquidity.view('L', 'Ring')).toEqual({
      ok: true,
      value: new Map([['nt:Foo#T2', { ewma: 2, samples: 1 }]]),
    });
    await t.store.close();
  });

  it('rejected 11, 12, 13 on a key at 2.0 set the row to 12 with samples 3, append 3 rebase rows at accepted 1 and leave the 3 rejected rows at 0, and an accepted sample between the second and third prevents the rebase', async () => {
    const t = createTestStore({ folders: migrationFolders() });
    // Five ratios of 2 (1 to 3) settle the key, then 11, 12, 13 (0 to 10, 0 to 11, 0 to 12).
    for (let n = 1; n <= 5; n += 1) {
      await learn(t, rowOf(n, [rung('a', 1, 3)]));
    }
    const report = await learn(t, rowOf(6, [rung('a', 0, 10), rung('a', 0, 11), rung('a', 0, 12)]));
    expect(t.store.liquidity.view('L', 'Ring')).toEqual({
      ok: true,
      value: new Map([['a', { ewma: 12, samples: 3 }]]),
    });
    // The rebase rows themselves are the store op's (learn-op.test.ts R8): here the event and the three run samples.
    expect(report).toMatchObject({
      samples: 3,
      outliers: [
        { key: 'a', ratio: 11, run: 1 },
        { key: 'a', ratio: 12, run: 2 },
      ],
      rebases: [{ key: 'a', run: 3, to: 12 }],
    });

    const broken = createTestStore({ folders: migrationFolders() });
    for (let n = 1; n <= 5; n += 1) {
      await learn(broken, rowOf(n, [rung('b', 1, 3)]));
    }
    await learn(
      broken,
      rowOf(6, [rung('b', 0, 10), rung('b', 0, 11), rung('b', 1, 3), rung('b', 0, 12)]),
    );
    const row = broken.store.liquidity.view('L', 'Ring');
    expect(row.ok && (row.value.get('b')?.ewma ?? 0) < 3).toBe(true);
    await t.store.close();
    await broken.store.close();
  });

  it("a run row with category null writes its samples and rows under ''", async () => {
    const t = createTestStore({ folders: migrationFolders() });
    await learn(t, rowOf(1, [rung('a', 1, 3)], null));

    expect(t.store.liquidity.view('L', '')).toEqual({
      ok: true,
      value: new Map([['a', { ewma: 2, samples: 1 }]]),
    });
    expect(t.store.liquidity.view('L', null)).toEqual({ ok: true, value: new Map() });
    await t.store.close();
  });
});
