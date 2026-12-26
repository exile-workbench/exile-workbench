// @layer module. The old pricer's 22.08.2026 collapse replayed through the real poll op (S12a AC39): each step's
// decision, the judge inputs read before the next step, the delist of step 4 and no vanish anywhere.
import { readFixture } from '@exile-workbench/config/testing';
import {
  LeagueIdSchema,
  ListingIdSchema,
  parseJson,
  type ListingId,
} from '@exile-workbench/contracts';
import type { JudgeInputs, OwnListing } from '@exile-workbench/store';
import { createTestStore, type TestStore } from '@exile-workbench/store/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { migrationFolders } from '../../migration-folders.ts';
import { writePoll } from './poll.ts';

const FIXTURE = 'apps/daemon/src/modules/shop-watch/fixtures/shop-stamp.json';
const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const ACCOUNT = 'Placeholder#0001';
const ORPHANS = 12;

const CollapseSchema = z.object({ total: z.number(), polls: z.number() }).nullable();
const StateSchema = z.object({
  previous: z
    .object({ completeAt: z.number(), total: z.number(), prevCompleteAt: z.number().optional() })
    .nullable(),
  lastObserved: z.number().nullable(),
  collapse: CollapseSchema,
});
const ReplaySchema = z.looseObject({
  replay: z.object({
    start: StateSchema,
    steps: z.array(
      z.object({
        name: z.string(),
        at: z.number(),
        seen: z.number(),
        total: z.number(),
        decision: z.object({
          refusal: z.string().nullable(),
          baseline: z.boolean(),
          collapse: CollapseSchema,
          delist: z.boolean(),
        }),
        after: StateSchema,
      }),
    ),
  }),
});

const replay = (): z.infer<typeof ReplaySchema>['replay'] => {
  const parsed = parseJson(readFixture(FIXTURE), ReplaySchema, FIXTURE);
  if (!parsed.ok) {
    throw new Error(`${FIXTURE} does not parse`);
  }
  return parsed.value.replay;
};

const ids = (prefix: string, n: number): ListingId[] =>
  Array.from({ length: n }, (_, i) =>
    ListingIdSchema.parse(`${prefix}${String(i).padStart(4, '0')}`),
  );

/** The judge inputs in the fixture's shape. */
const stateOf = (inputs: JudgeInputs): z.infer<typeof StateSchema> => ({
  previous:
    inputs.baseline === null
      ? null
      : {
          completeAt: inputs.baseline.ts,
          total: inputs.baseline.total,
          ...(inputs.baseline.prevBaselineTs === null
            ? {}
            : { prevCompleteAt: inputs.baseline.prevBaselineTs }),
        },
  lastObserved: inputs.lastObserved,
  collapse: inputs.collapse,
});

type Step = z.infer<typeof ReplaySchema>['replay']['steps'][number];

/** lastObserved 363 as one shop_polls row, and unstamped rows step 4's union does not hold. */
const seed = async (test: TestStore, orphans: readonly ListingId[]): Promise<boolean> => {
  const seeded = test.store.shopWatch.recordPoll({
    poll: {
      ts: test.wall.nowMs(),
      league: LEAGUE,
      account: ACCOUNT,
      total: 363,
      searched: orphans.length,
      resolved: 0,
      seen: orphans.length,
      searches: 1,
      fetches: 0,
      stopped: null,
      baseline: false,
      delisted: false,
      refusal: 'the enumeration is incomplete (12 of 363)',
      collapseTotal: null,
      collapsePolls: null,
      stamped: 0,
      added: orphans.length,
      stockHash: '',
      evidence: '',
    },
    seenIds: orphans,
    stamps: [],
  });
  await test.mono.advanceAsync(0);
  return (await seeded).ok;
};

const inputsOf = (test: TestStore): z.infer<typeof StateSchema> => {
  const read = test.store.shopWatch.judgeInputs(LEAGUE, ACCOUNT);
  if (!read.ok) {
    throw new Error(read.error.detail);
  }
  return stateOf(read.value);
};

/** One step through the real poll op at the step's wall time. */
const runStep = async (
  test: TestStore,
  step: Step,
  walked: readonly ListingId[],
): Promise<boolean> => {
  test.wall.set(step.at);
  const pending = writePoll(
    {
      store: test.store.shopWatch,
      wallMs: () => test.wall.nowMs(),
      log: { info: () => undefined, warn: () => undefined },
    },
    {
      league: LEAGUE,
      account: ACCOUNT,
      walk: {
        kind: 'walked',
        ids: walked,
        total: step.total,
        firstQueryId: null,
        firstRecordId: null,
        searches: 1,
        fetches: 1,
        pages: 1,
        stopped: null,
        boundary: [],
        fetchRefused: false,
      },
      sweep: null,
      describe: { fetches: 0, described: 0 },
    },
  );
  await test.mono.advanceAsync(0);
  return (await pending).ok;
};

/** The newest poll row in the fixture's decision shape. */
const decisionOf = (test: TestStore): Step['decision'] => {
  const newest = test.store.shopWatch.newestPolls(LEAGUE, ACCOUNT, 1);
  const row = newest.ok ? newest.value[0] : undefined;
  if (row === undefined) {
    throw new Error('no poll row');
  }
  const { collapseTotal, collapsePolls } = row;
  return {
    refusal: row.refusal,
    baseline: row.baseline,
    collapse:
      collapseTotal === null || collapsePolls === null
        ? null
        : { total: collapseTotal, polls: collapsePolls },
    delist: row.delisted,
  };
};

const rowsOf = (test: TestStore): readonly OwnListing[] => {
  const all = test.store.shopWatch.listings(LEAGUE, ACCOUNT, { gone: true });
  return all.ok ? all.value : [];
};

describe('shop-stamp replay', () => {
  const opened: TestStore[] = [];
  afterEach(async () => {
    await Promise.all(opened.splice(0).map(async (t) => t.store.close()));
  });

  it('the 22.08.2026 collapse 5 steps written through the real poll op answer each step decision, the reads before the next step equal its after, step 4 stamps every absent row delisted and no step stamps one vanished', async () => {
    const { start, steps } = replay();
    const test = createTestStore({
      folders: migrationFolders(),
      now: (steps[0]?.at ?? 0) - 60_000,
    });
    opened.push(test);
    const pool = ids('s', 207);
    expect(await seed(test, ids('o', ORPHANS))).toBe(true);
    expect(inputsOf(test)).toEqual(start);

    const absentAtDelist: ListingId[][] = [];
    for (const [i, step] of steps.entries()) {
      const walked = pool.slice(0, step.seen);
      expect(await runStep(test, step, walked), step.name).toBe(true);
      const refusal = step.decision.refusal?.replaceAll('—', '-') ?? null;
      expect(decisionOf(test), step.name).toEqual({ ...step.decision, refusal });
      expect(inputsOf(test), step.name).toEqual(step.after);
      const rows = rowsOf(test);
      expect(
        rows.filter((r) => r.goneKind === 'vanished'),
        step.name,
      ).toEqual([]);
      const union = new Set(walked);
      absentAtDelist.push(
        i === 3 ? rows.filter((r) => !union.has(r.listingId)).map((r) => r.listingId) : [],
      );
      expect(
        rows.filter((r) => r.goneKind === 'delisted').map((r) => r.listingId),
        step.name,
      ).toEqual(absentAtDelist.flat());
    }
    expect(absentAtDelist.flat()).toHaveLength(ORPHANS + 171 - 53);
    expect(
      rowsOf(test)
        .filter((r) => r.goneAtMs === null)
        .map((r) => r.listingId),
    ).toEqual(pool.slice(0, 53));
  });
});
