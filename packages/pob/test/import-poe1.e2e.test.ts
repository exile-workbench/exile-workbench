// @layer e2e. S43 R6, R7, AC2: PoB's own PoE1 sample through the module's reader, a real PoB and the list of what is missing.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { withEngine } from './corpus.testkit.ts';
import { gapsIn, kinds, poe1Sample } from './import.testkit.ts';

describe("PoB's PoE1 sample", () => {
  it(
    'every worn item, jewel, gem and passive is placed or named',
    async () => {
      const { character } = poe1Sample();
      const { made, gaps } = await withEngine('pob1', async (ask) =>
        gapsIn(ask, 'poe1', character),
      );

      const things = [...character.equipment, ...character.jewels];
      expect(things).toHaveLength(25);
      expect(new Set(made.placed.map(({ id }) => id))).toEqual(new Set(things.map(({ id }) => id)));

      // None of them is an abyss jewel.
      const gems = character.equipment.flatMap(({ socketedItems = [] }) => socketedItems);
      const held = made.facts.skillGroups
        .filter(({ grantedBy }) => grantedBy === null)
        .flatMap((group) => group.gems);
      expect(gems).toHaveLength(20);
      expect(held).toHaveLength(gems.length);

      const allocated = new Set(made.facts.passives.allocated.map(({ id }) => id));
      expect(character.passives.hashes.filter((id) => !allocated.has(id))).toEqual([]);
      expect(gaps.filter(({ kind }) => kind !== 'line').map(({ what }) => what)).toEqual([
        // It wears no shield.
        'Tempest Shield',
        '3 passives of cluster jewels: Small Jewel Socket, Dragon Hunter, Fire Resistance',
      ]);
      const lines = made.facts.items.flatMap((each) => each.lines);
      expect(kinds(gaps, 'line')).toHaveLength(
        lines.filter(({ understood }) => !understood).length,
      );
    },
    loadScaledMs(60_000),
  );
});
