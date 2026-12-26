// @layer unit. S29 R11, R15: each route answer and the event parse, a PUT body of "yes" or with a second member and a snapshots answer carrying items are refused.
import { describe, expect, it } from 'vitest';
import { runCase } from '../../fixtures/mutate.ts';
import { stashCases, stashSnapshotsAnswerCase } from '../../fixtures/stash.cases.ts';
import {
  StashSnapshotItemsAnswerSchema,
  StashSnapshotsAnswerSchema,
  StashTrackBodySchema,
} from './routes.ts';

describe('stash routes contracts', () => {
  it('each answer fixture parses and each mutation row fails at its path', () => {
    const rows = stashCases.flatMap((schemaCase) => runCase(schemaCase));
    expect(rows.filter((row) => row.row === 'fixture')).toHaveLength(6);
    expect(rows.filter((row) => !row.passed)).toEqual([]);
  });

  it('a PUT body of tracked "yes" or with a second member is refused', () => {
    expect(StashTrackBodySchema.safeParse({ tracked: true }).success).toBe(true);
    expect(StashTrackBodySchema.safeParse({ tracked: 'yes' }).success).toBe(false);
    expect(StashTrackBodySchema.safeParse({ tracked: true, extra: 1 }).success).toBe(false);
  });

  it('an items answer may say its items are pruned, and only so', () => {
    const none = { id: 1, items: [], next: null };
    const parses = (answer: unknown): boolean =>
      StashSnapshotItemsAnswerSchema.safeParse(answer).success;
    expect([
      parses(none),
      parses({ ...none, itemsPruned: true }),
      parses({ ...none, itemsPruned: false }),
    ]).toEqual([true, true, false]);
  });

  it('TS-MOD-27: a snapshot may carry its priced and walked item counts as one member, both whole, not negative, priced at most walked, or none', () => {
    const parses = (counts: object): boolean =>
      StashSnapshotsAnswerSchema.safeParse({
        league: 'Mercenaries',
        snapshots: [
          {
            id: 1,
            takenAtMs: 1,
            closedAtMs: 2,
            complete: true,
            totalChaos: 0,
            divineChaos: 200,
            passAtMs: 1,
            tabsWalked: 1,
            error: null,
            ...counts,
          },
        ],
        next: null,
      }).success;
    const counts = (itemCounts: unknown): boolean => parses({ itemCounts });
    expect([
      parses({}),
      counts({ priced: 0, total: 1472 }),
      counts({ priced: 0, total: 0 }),
      counts({ priced: 1472, total: 1472 }),
    ]).toEqual([true, true, true, true]);
    expect([
      counts({ priced: 1 }),
      counts({ total: 1 }),
      counts({ priced: 6, total: 5 }),
      counts({ priced: -1, total: 1 }),
      counts({ priced: 1, total: 1.5 }),
      counts({ priced: 1, total: 2, walked: 2 }),
      counts(null),
      parses({ pricedItems: 1, totalItems: 2 }),
    ]).toEqual([false, false, false, false, false, false, false, false]);
  });

  it('a snapshots answer carrying items is refused', () => {
    expect(
      runCase(stashSnapshotsAnswerCase).find((row) => row.label === 'snapshots.0.items []'),
    ).toMatchObject({ passed: true });
  });
});
