// @layer unit. The search over sets on made-up worlds where every combination can be counted: how near its answer is to the best one, and what a set may never be.
import { DivineSchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { ordinal } from '../../builds/build-id.ts';
import { chosenSets } from './choose.ts';
import { searchSets } from './search.ts';
import { priceOf, setKey, type ItemSet, type MeasuredSet } from './sets.ts';
import { allSets, item, madeWorld, randomWorld, type MadeWorld } from './sets.testkit.ts';

const BUDGET = DivineSchema.parse(3);
const LIMIT = 144;

const searched = async (
  world: MadeWorld,
  { limit = LIMIT, budget = BUDGET } = {},
): Promise<readonly MeasuredSet[]> =>
  searchSets({
    ...{ slots: world.slots, margins: world.margins, budget, limit, measure: world.measure },
    known: [[], ...world.slots.flat().map((one): ItemSet => [one])].map(world.valueOf),
  });

const bestOf = (sets: readonly MeasuredSet[]): MeasuredSet | undefined =>
  chosenSets(sets, { budget: BUDGET, top: 1 })[0]?.set;

const namesOf = (set: MeasuredSet | undefined): readonly string[] =>
  (set?.items ?? []).map(({ id }) => id).toSorted(ordinal);

describe('the search over sets', () => {
  it('comes to the best of all 625 combinations, or next to it, in 24 random worlds', async () => {
    const seeds = Array.from({ length: 24 }, (_, i) => i + 1);

    const reached = await Promise.all(
      seeds.map(async (seed) => {
        const world = randomWorld(seed);
        const best = bestOf(allSets(world).map(world.valueOf))?.score ?? 0;
        const found = bestOf(await searched(world))?.score ?? 0;
        return { share: best === 0 ? 1 : found / best, asked: world.asked().length };
      }),
    );

    expect(Math.max(...reached.map(({ asked }) => asked))).toBeLessThanOrEqual(LIMIT);
    expect(Math.min(...reached.map(({ share }) => share))).toBeGreaterThan(0.95);
    expect(reached.filter(({ share }) => share === 1).length).toBeGreaterThanOrEqual(22);
  });

  it('repairs with one item what another one loses', async () => {
    const world = madeWorld([
      [item('Gloves', 'strong', { score: 0.5, effects: [-20], breaks: true })],
      [item('Boots', 'resistant', { score: -0.05, effects: [20] })],
    ]);

    expect(namesOf(bestOf(await searched(world)))).toEqual(['resistant', 'strong']);
  });

  it('finds two items that gain only together', async () => {
    const world = madeWorld(
      [
        [item('Gloves', 'one', { score: 0 }), item('Gloves', 'plain', { score: 0.1 })],
        [item('Boots', 'two', { score: 0 }), item('Boots', 'simple', { score: 0.1 })],
      ],
      { pairs: [{ ids: ['one', 'two'], more: 1 }] },
    );

    expect(namesOf(bestOf(await searched(world)))).toEqual(['one', 'two']);
  });

  it('asks for no set over the budget and for none with one listing twice', async () => {
    const twice = (slot: string) => item(slot, 'same', { divine: 1, score: 0.4 });
    const world = madeWorld([
      [twice('Ring 1'), item('Ring 1', 'a', { divine: 2, score: 0.35 })],
      [twice('Ring 2'), item('Ring 2', 'b', { divine: 2, score: 0.3 })],
      [item('Belt', 'c', { divine: 2, score: 0.3 })],
    ]);

    const sets = await searched(world);

    expect(world.asked().length).toBeGreaterThan(0);
    for (const items of world.asked()) {
      expect(priceOf(items)).toBeLessThanOrEqual(BUDGET);
      expect(new Set(items.map(({ id }) => id)).size).toBe(items.length);
    }
    expect(namesOf(bestOf(sets))).toEqual(['a', 'same']);
  });

  it('measures no set twice and none over the limit, and ends when the run is cut', async () => {
    const world = randomWorld(7);
    const few = await searched(world, { limit: 30 });
    expect(world.asked()).toHaveLength(30);
    expect(new Set(world.asked().map(setKey)).size).toBe(30);

    const cut = await searchSets({
      ...{ slots: world.slots, margins: world.margins, budget: BUDGET, limit: LIMIT },
      known: [world.valueOf([])],
      measure: async (sets) => Promise.resolve(sets.slice(0, 2).map(world.valueOf)),
    });
    expect(few.length).toBeGreaterThan(cut.length);
    expect(cut).toHaveLength(3);
  });
});
