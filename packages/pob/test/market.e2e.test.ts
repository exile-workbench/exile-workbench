// @layer e2e. PoE2: the rows of `upgrades` on a real PoB against `try` on their handles, and the queries of two engines. The market is recorded: no request leaves.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { RowSchema } from '../src/measure/row.ts';
import { onMarket, withGame, worthOf } from './market-parts.testkit.ts';

const seen = onMarket('poe2');

describe('a printed row', () => {
  it('equals try on its handle, with carry its second column', () => {
    const { rows } = seen();
    expect(rows.map(({ slot }) => slot)).toEqual([
      'Ring 1',
      'Ring 1',
      'Gloves',
      'Gloves',
      'Amulet',
    ]);
    expect(rows.map(({ tried }) => worthOf(tried))).toEqual(
      rows.map(({ first }) => worthOf(first)),
    );
    expect(rows.map(({ carried }) => worthOf(carried))).toEqual(
      rows.map(({ second }) => worthOf(second)),
    );
  });

  it('holds the numbers of the build that `change` makes of it', () => {
    expect(seen().rows.flatMap(({ wrong }) => wrong)).toEqual([]);
  });

  // PoB adds equal runes up: their one line is left behind whole when one of them goes over.
  it('moves one of two equal runes into one socket, and the anoint', () => {
    const runes = ['rune: 1 of 2 Greater Glacial Rune'];
    const anoint = ['anoint: Allocates Gem Enthusiast'];
    expect(seen().rows.map(({ moved }) => moved)).toEqual([[], [], runes, runes, anoint]);
    expect(seen().rows.map(({ stayed }) => stayed)).toEqual([[], [], runes, runes, []]);
    const gloves = seen().rows.filter(({ slot }) => slot === 'Gloves');
    expect(gloves.map(({ second }) => second.moved)).not.toEqual(
      gloves.map(({ first }) => first.moved),
    );
  });
});

const BestSchema = z.object({
  best_that_breaks: z.object({
    items: z.array(z.object({ slot: z.string(), handle: z.string() })),
    row: RowSchema,
  }),
});

// The seam: the items of several slots go into one state of a real PoB, and it is the state `try` makes of them.
describe('a set of `outfit`', () => {
  it(
    'equals try on all its handles at once',
    async () => {
      const { best, tried } = await withGame('poe2', async ({ pob, id }) => {
        const by = ['FireResistTotal', 'LightningResistTotal'].map((stat) => ({ stat, weight: 1 }));
        // No set reaches the floor, so the best one by the score is told: an item in each slot.
        const hold = [{ stat: 'FireResistTotal', least: 9000 }];
        const slots = ['Ring 1', 'Gloves'];
        const { data } = await pob.answered('outfit', { build_id: id, slots, budget: 9, by, hold });
        const { best_that_breaks: set } = BestSchema.parse(data);
        const changes = set.items.map(({ slot, handle }) => ({ kind: 'item', slot, id: handle }));
        const answer = await pob.answered('try', { build_id: id, changes });
        return { best: set, tried: z.object({ row: RowSchema }).parse(answer.data).row };
      });

      expect(best.items.map(({ slot }) => slot)).toEqual(['Ring 1', 'Gloves']);
      expect(best.row.moved.length).toBeGreaterThan(0);
      expect(best.row.moved).toEqual(tried.moved);
    },
    loadScaledMs(120_000),
  );
});

describe('a slot weighed on two engines', () => {
  it('gives byte-equal queries', () => {
    expect(seen().queries[0]).toContain('"weight":');
    expect(seen().again).toEqual(seen().queries);
  });
});
