// @layer unit. S13 R22, AC26: every ladder-pure.json dropOrder case with a liquidity array: the blended key over
// S4's prior at the case's own depth, and the drop order, relax order and droppable set read through it.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { keyedStat } from '../liquidity/blend.ts';
import { loadLadderPure } from '../testing/old-pricer/ladder-pure.ts';
import type { KeyedStat, StatFilter } from '../types.ts';
import { dropKey, droppableSet, dropOrder, relaxOrder } from './drop-order.ts';
import { isIdentity } from './is-identity.ts';

const SourceSchema = z.looseObject({ name: z.string().nullable(), tier: z.number().nullable() });
const CaseStatSchema = z.looseObject({
  tradeId: z.string(),
  statRef: z.string(),
  text: z.string(),
  tag: z.string(),
  min: z.number().nullable(),
  dp: z.boolean(),
  goodness: z.number().nullable(),
  sources: z.array(SourceSchema),
  depth: z.number().nullable(),
  identity: z.boolean(),
  key: z.number(),
  source: z.enum(['prior', 'blended', 'learned']),
});
const DropOrderCaseSchema = z.looseObject({
  name: z.string(),
  liquidity: z.array(
    z.looseObject({ stat_id: z.string(), drop_ratio_ewma: z.number(), samples: z.number() }),
  ),
  stats: z.array(CaseStatSchema),
  dropOrder: z.array(z.looseObject({ text: z.string(), key: z.number(), source: z.string() })),
  relaxOrder: z.array(z.string()),
  droppable: z.array(z.string()),
});

type CaseStat = z.infer<typeof CaseStatSchema>;

const statOf = (stat: CaseStat): StatFilter => ({
  tradeIds: [stat.tradeId],
  text: stat.text,
  statRef: stat.statRef,
  tag: stat.tag,
  roll: { min: stat.min, max: null, dp: stat.dp, tradeInvert: false, goodness: stat.goodness },
  option: null,
  sourceTiers: stat.sources.map((source) => source.tier),
  sourceNames: stat.sources.map((source) => source.name),
  hidden: false,
  disabled: false,
});

const cases = (): z.infer<typeof DropOrderCaseSchema>[] => {
  const section = loadLadderPure().sections.find((s) => s.section === 'dropOrder');
  const raw = section !== undefined && 'cases' in section ? (section.cases ?? []) : [];
  return z.array(DropOrderCaseSchema).parse(raw);
};

/** Vitest's asymmetric matcher, typed as the unknown it is: a key equal to 12 digits. */
const closeTo = (key: number): unknown => expect.closeTo(key, 12);

const texts = (list: readonly StatFilter[]): string[] => list.map((stat) => stat.text);

describe('drop order fixture', () => {
  it("every ladder-pure.json dropOrder case with a liquidity array gives each stat the case's key and source and the case's dropOrder, relaxOrder and droppable lists", () => {
    const all = cases();
    const disagreements: string[] = [];
    expect(all.filter((c) => c.liquidity.length > 0).length).toBeGreaterThan(0);
    for (const c of all) {
      const stats = c.stats.map(statOf);
      const view = new Map(
        c.liquidity.map((row) => [
          row.stat_id,
          { ewma: row.drop_ratio_ewma, samples: row.samples },
        ]),
      );
      const keys = new Map(
        stats.map((stat, i) => [
          stat,
          keyedStat(stat, { prior: dropKey(stat, c.stats[i]?.depth ?? null), view }),
        ]),
      );
      const keyOf = (stat: StatFilter): KeyedStat =>
        keys.get(stat) ?? { key: Number.NaN, source: 'prior' };

      expect({ name: c.name, keys: stats.map(keyOf) }).toEqual({
        name: c.name,
        keys: c.stats.map((stat) => ({ key: closeTo(stat.key), source: stat.source })),
      });
      expect({
        name: c.name,
        order: dropOrder(stats, keyOf).map((stat) => ({ text: stat.text, ...keyOf(stat) })),
      }).toEqual({
        name: c.name,
        order: c.dropOrder.map((row) => ({
          text: row.text,
          key: closeTo(row.key),
          source: row.source,
        })),
      });
      expect({ name: c.name, relax: texts(relaxOrder(stats, keyOf)) }).toEqual({
        name: c.name,
        relax: c.relaxOrder,
      });
      // The droppable set is the drop order minus S4's PoE2 identity rule; where the old PoE1 rule disagrees
      // (an influence tag), the stat is pinned below as a finding, never fitted.
      const disagree = c.stats.filter((stat, i) => {
        const own = stats[i];
        return own !== undefined && isIdentity(own) !== stat.identity;
      });
      disagreements.push(...disagree.map((stat) => `${c.name}: ${stat.text}`));
      const oldDroppable = c.droppable.filter(
        (text) => !disagree.some((stat) => stat.text === text),
      );
      expect({
        name: c.name,
        droppable: texts(droppableSet(stats, keyOf)).filter(
          (text) => !disagree.some((stat) => stat.text === text),
        ),
      }).toEqual({ name: c.name, droppable: oldDroppable });
    }
    // The old PoE1 rule's influence tag and gem-level explicits (#425), which S4's PoE2 rule does not hold.
    expect(disagreements).toEqual([
      'an influenced rare: #% increased Energy Shield Recovery rate',
      'a gem package by its ref, not by a tag: # to Level of all Skill Gems',
      'a gem package by its ref, not by a tag: # to Level of all Skill Gems',
      'a gem package by its ref, not by a tag: # to Level of all Physical Skill Gems',
    ]);
  });
});
