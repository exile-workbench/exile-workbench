// @layer e2e. S45 AC1, AC3, AC7, AC9, AC11: `plan` on corpus builds in a real PoB: greedy steps each the best of its own list, the whole plan measured as one state, the path to a keystone node by node, a respec within `swap`, a cluster passive like any other, and PoE1 as PoE2.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { fileOf, xmlOf } from './corpus.testkit.ts';
import { sharedPobs, type Opened } from './pob.testkit.ts';

const shared = sharedPobs();
// PoB numbers the passives of a cluster jewel from 65536 up (P1:Classes/PassiveSpec.lua:574).
const CLUSTER_IDS = 65_536;
const PLAN_MS = loadScaledMs(240_000);

const ChangeSchema = z.object({ kind: z.string() }).loose();
const RowSchema = z.object({
  name: z.string(),
  status: z.string(),
  score: z.number().nullable(),
  points: z.number().nullable(),
  pointsSpare: z.number().nullable().optional(),
  changes: z.array(ChangeSchema),
});
const WholeSchema = z.object({ row: RowSchema });
const StepSchema = z.object({ row: RowSchema, points: z.number(), perPoint: z.unknown() });
const NamedSchema = z.object({ id: z.number(), name: z.string() });
const PlanSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('points'),
    asked: z.number(),
    steps: z.array(StepSchema),
    whole: WholeSchema.nullable(),
    respec: z
      .object({
        swap: z.number(),
        freed: z.number(),
        out: z.array(z.object({ passive: NamedSchema, went: z.array(NamedSchema) })),
        skipped: z.array(z.object({ passive: NamedSchema, why: z.string() })),
      })
      .nullable(),
    points: z.object({ spent: z.number(), left: z.number().nullable() }),
  }),
  z.object({
    kind: z.literal('to'),
    target: NamedSchema,
    nodes: z.array(NamedSchema.extend({ share: z.unknown(), why: z.string().nullable() })),
    whole: WholeSchema,
    points: z.object({ spent: z.number() }),
  }),
]);
const PlannedSchema = z.object({ plan: PlanSchema });
type Planned = z.infer<typeof PlanSchema>;

const RankedSchema = z.object({
  rows: z.array(z.object({ rank: z.number().nullable(), part: z.string(), row: RowSchema })),
});

const ShownSchema = z.object({
  passives: z.object({ allocated: z.array(z.object({ id: z.number() })) }),
});

type Told = { readonly text: string; readonly plan: Planned };

const planned = async (pob: Opened, args: object): Promise<Told> => {
  const { text, data } = await pob.answered('plan', { ...args, wait_s: 50 });
  return { text, plan: PlannedSchema.parse(data).plan };
};

const pointsOf = (plan: Planned): Extract<Planned, { readonly kind: 'points' }> => {
  if (plan.kind !== 'points') {
    throw new Error(`a plan of points was asked, ${plan.kind} came`);
  }
  return plan;
};
const pathOf = (plan: Planned): Extract<Planned, { readonly kind: 'to' }> => {
  if (plan.kind !== 'to') {
    throw new Error(`a path was asked, ${plan.kind} came`);
  }
  return plan;
};

const changesOf = (rows: readonly { readonly changes: readonly unknown[] }[]): readonly unknown[] =>
  rows.flatMap(({ changes }) => changes);

/** `plan` with `points` 4 on a corpus build, and `rank` of the same list on the same build: what step 1 must be. */
const fourPoints = async (corpus: string) =>
  await shared.withPob(async (pob) => {
    const id = await pob.made('load', { xml: fileOf(corpus) });
    const told = await planned(pob, { build_id: id, points: 4 });
    const ranked = await pob.answered('rank', {
      build_id: id,
      list: { list: 'passives', within: 4 },
      rows: 1500,
    });
    const best = RankedSchema.parse(ranked.data).rows.find(({ part }) => part === 'clean');
    return { ...told, best };
  });

const expectFourPoints = ({ text, plan, best }: Awaited<ReturnType<typeof fourPoints>>): void => {
  const { steps, whole, points } = pointsOf(plan);
  const [first] = steps;

  expect(steps.length).toBeGreaterThan(0);
  expect(points.spent).toBe(steps.reduce((sum, { points: taken }) => sum + taken, 0));
  expect(points.spent).toBeLessThanOrEqual(4);
  // Step 1 stands on the build as it is: the best per point of `rank`'s own list.
  expect(first?.row.name).toBe(best?.row.name);
  expect(whole?.row.status).toBe('measured');
  expect(whole?.row.changes).toEqual(changesOf(steps.map(({ row }) => row)));
  expect(text).toMatch(/^The whole plan, measured as one state against the build as it was: /mu);
  expect(text).toContain(`Points: the plan spends ${String(points.spent)} of the 4 asked`);
  expect(text).toMatch(/\nStep 1: .*, score .* per point as measured at its step/u);
  expect(text).toMatch(/\nWhat these numbers stand on:\n/u);
};

describe('plan on a real PoB', () => {
  it(
    'spends 4 points of a PoE2 build step by step and measures the whole plan',
    async () => {
      expectFourPoints(await fourPoints('p2-made-two-sets'));
    },
    PLAN_MS,
  );

  it(
    'spends 4 points of a PoE1 build',
    async () => {
      expectFourPoints(await fourPoints('p1-dual-savior'));
    },
    PLAN_MS,
  );

  it(
    'lists every node of the path to a keystone with its share',
    async () => {
      const { text, plan } = await shared.withPob(async (pob) => {
        const id = await pob.made('load', { xml: xmlOf('p2-made-two-sets') });
        return await planned(pob, { build_id: id, to: 'Eldritch Battery' });
      });
      const { target, nodes, whole, points } = pathOf(plan);

      expect(target.name).toBe('Eldritch Battery');
      expect(nodes.at(-1)).toMatchObject(target);
      expect(nodes).toHaveLength(points.spent);
      expect(nodes.filter(({ share }) => typeof share !== 'number')).toEqual([]);
      expect(whole.row.status).toBe('measured');
      nodes.forEach(({ id, name }, at) => {
        expect(text).toContain(`\n${String(at + 1)}. ${name} (id ${String(id)}`);
      });
    },
    PLAN_MS,
  );

  it(
    'gives back at most swap points and skips a removal that breaks',
    async () => {
      const { text, plan } = await shared.withPob(async (pob) => {
        const id = await pob.made('load', { xml: xmlOf('p1-dual-savior') });
        return await planned(pob, { build_id: id, points: 1, swap: 3 });
      });
      const { respec, steps, whole } = pointsOf(plan);

      expect(respec?.freed).toBeLessThanOrEqual(3);
      expect(respec?.skipped.length).toBeGreaterThan(0);
      expect(whole?.row.status).toBe('measured');
      expect(whole?.row.changes.filter(({ kind }) => kind === 'passive')).toHaveLength(
        (respec?.out.length ?? 0) + steps.length,
      );
      expect(text).toMatch(/\n {3}Not given back: .+: /u);
    },
    PLAN_MS,
  );

  it(
    'counts a cluster passive like any other',
    async () => {
      const { text, plan, held } = await shared.withPob(async (pob) => {
        const id = await pob.made('load', { xml: xmlOf('p1-perforate') });
        const shown = await pob.answered('show', { build_id: id, part: 'passives' });
        const { allocated } = ShownSchema.parse(shown.data).passives;
        return { ...(await planned(pob, { build_id: id, points: 1 })), held: allocated };
      });
      const { steps, whole, points } = pointsOf(plan);

      // The passives of its cluster jewels are allocated: PoB gives them ids past the tree's.
      expect(held.filter(({ id }) => id >= CLUSTER_IDS).length).toBeGreaterThan(0);
      expect(steps).toHaveLength(1);
      expect(whole?.row.status).toBe('measured');
      expect(whole?.row.changes).toEqual(changesOf(steps.map(({ row }) => row)));
      expect(points.left).toBe(steps[0]?.row.pointsSpare);
      expect(text).toMatch(/\nPoints: the plan spends 1 of the 1 asked, -?\d+ /u);
    },
    PLAN_MS,
  );
});
