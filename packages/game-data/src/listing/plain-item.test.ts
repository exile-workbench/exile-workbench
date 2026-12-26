// @layer unit. S12b R26: the item text of a row GGG sends with no rarity, and what the gem schema lets through.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJsonText } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { gemTextOf, PlainItemSchemas, plainTextOf } from './plain-item.ts';

const ROWS = 'packages/game-data/test/fixtures/poe2/listings/no-rarity-1-0.ndjson';
const RowSchema = z.object({ item: z.looseObject({}) });
const itemOf = (name: string) => {
  const line = readFixture(ROWS)
    .split('\n')
    .find((l) => l.startsWith(`{"name":"${name}"`));
  const json = parseJsonText(line ?? '');
  return RowSchema.parse(json.ok ? json.value : null).item;
};

describe('plain items', () => {
  it("a currency row's text writes a value's markup as its shown word", () => {
    const item = PlainItemSchemas.Currency.parse(itemOf('legacy-rune'));
    expect(plainTextOf(item)).toContain("\nLimited to: 1 Aldur's Legacy\n");
  });

  it('a lineage gem carries a flavour text, which no search reads, and a member no row carried still refuses', () => {
    const gem = itemOf('support-gem');
    const lineage = { ...gem, flavourText: ['A line.\r', 'Another.'] };
    expect(PlainItemSchemas.Gem.safeParse(lineage).success).toBe(true);
    expect(PlainItemSchemas.Gem.safeParse({ ...gem, sanctified: true }).success).toBe(false);
  });

  it('writes a gem known by its name alone, its level under the tags where EE2 reads it, none when it is not known', () => {
    expect(gemTextOf({ name: 'Runic Infusion', kind: 'support', level: null })).toBe(
      'Item Class: Support Gems\nRarity: Gem\nRunic Infusion\n',
    );
    expect(gemTextOf({ name: 'Rain of Blades', kind: 'skill', level: 20 })).toBe(
      'Item Class: Skill Gems\nRarity: Gem\nRain of Blades\n--------\nSkill\nLevel: 20\n',
    );
  });

  it.each([
    ['Test of Time Barya', 'Trial Coins'],
    ['Djinn Barya', 'Trial Coins'],
    ['Inscribed Ultimatum', 'Trial Coins'],
    ['Soul Core of Vizoma', 'Socketable'],
    ["Atziri's Soul Core of Alacrity", 'Socketable'],
    ['Legacy of Gatecrasher', 'Socketable'],
    ['Adept Rune', 'Socketable'],
    ['Ancient Rune of Blades', 'Socketable'],
    ['Hawk Idol', 'Socketable'],
    ['Orb of Alchemy', 'Stackable Currency'],
  ])('%s is written with the class %s', (typeLine, itemClass) => {
    const item = PlainItemSchemas.Currency.parse({ ...itemOf('soul-core'), typeLine });
    expect(plainTextOf(item).split('\n')[0]).toBe(`Item Class: ${itemClass}`);
  });
});
