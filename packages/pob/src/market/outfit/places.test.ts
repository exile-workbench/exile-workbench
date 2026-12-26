// @layer unit. Which slots a run searches, which it names instead, and a floor the build has no number for.
import { describe, expect, it } from 'vitest';
import { wearing } from '../slot.testkit.ts';
import { openedOn, upgradeWorld, worn } from '../upgrades.testkit.ts';
import { holdsRefusal, placesOf } from './places.ts';

describe('the slots of a set', () => {
  it('are those that are asked for, each once, with what is worn there', async () => {
    const opened = await openedOn(upgradeWorld([worn('Gloves')]));

    const { places, skipped } = await placesOf(opened, { slots: ['Gloves', 'Belt', 'Gloves'] });

    expect(places.map(({ slot, worn: item }) => [slot, item?.name])).toEqual([
      ['Gloves', 'Old Gloves'],
      ['Belt', undefined],
    ]);
    expect(skipped).toEqual([]);
  });

  it('are what the Squire wears too where the build lives by him, and his empty ones are named', async () => {
    const opened = await openedOn(upgradeWorld([worn('Squire Gloves'), worn('Squire Boots')]));

    const { places, skipped } = await placesOf(opened, { slots: null });

    expect(places.map(({ slot }) => slot).slice(-2)).toEqual(['Squire Gloves', 'Squire Boots']);
    expect(skipped.map(({ slot }) => slot).filter((slot) => slot.startsWith('Squire'))).toEqual([
      ...['Squire Weapon 1', 'Squire Weapon 2', 'Squire Helmet', 'Squire Body Armour'],
    ]);
  });

  it('name no slot of a Squire the build has not', async () => {
    const { skipped } = await placesOf(await openedOn(upgradeWorld([])), { slots: null });

    expect(skipped.filter(({ slot }) => slot.startsWith('Squire'))).toEqual([]);
  });
});

describe('a floor', () => {
  it('for an output with no number is refused with the closest names', () => {
    expect(holdsRefusal([{ stat: 'Life', least: 1 }], wearing([]))).toBeNull();
    expect(holdsRefusal([{ stat: 'Lief', least: 1 }], wearing([]))).toMatchObject({
      message: '"Lief" in `hold` is no number of this build. Nothing was searched.',
    });
  });
});
