// Test kit of the vision rule: the fixture set's names (S39 AC3: the reward rows and the glass names the probe read), their records and lines placed by their centre. Test code only.
import type { GemKind, ItemName } from '@exile-workbench/game-data';
import type { ScreenLine } from './screen-lines.ts';

/** PoE2's reward rows of the probe's eight views, each name once. */
const REWARD_NAMES = [
  'Rune of Vital Flame',
  'Ancient Rune of Dueling',
  'Ancient Rune of Retaliation',
  'Ancient Rune of Animosity',
  'Ancient Rune of the Horde',
  "Artificer's Orb",
  'Ward Rune',
  'Mind Rune',
  'Ancient Rune of Splinters',
  'Rune of the Blossom',
  'Rune of Culmination',
  'Rune of Vitality',
  "Armourer's Scrap",
  'Greater Adept Rune',
  'Greater Glacial Rune',
  'Adept Rune',
  'Glacial Rune',
  'Celestial Alloy',
  'Sovereign Alloy',
  'Mystic Alloy',
  'Prismatic Alloy',
  'Swift Alloy',
  'Cyclonic Alloy',
  'Orb of Alchemy',
  'Warding Rune of Symbiosis',
  'Warding Rune of Salvaging',
  'Warding Rune of Annihilation',
  'Warding Rune of Heart',
  'Warding Rune of Glancing',
  'Warding Rune of Stability',
  'Warding Rune of Courage',
  'Warding Rune of Reinforcement',
  'Greater Charging Rune',
  'Greater Ward Rune',
  "Countess Seske's Rune of Archery",
  'Perfect Orb of Transmutation',
  'Perfect Orb of Augmentation',
  'Masterwork Rune',
  'Ancient Rune of Witchcraft',
  'Rune of Reach',
  'Rune of Foundations',
  'Rune of Renown',
  'Lesser Ward Rune',
  'Lesser Mind Rune',
] as const;

/** PoE1's glass: the currency, and each unique with its base. */
const CURRENCY_NAMES = [
  'Orb of Annulment',
  'Orb of Unmaking',
  'Chaos Orb',
  'Tainted Chaos Orb',
  'Tempering Orb',
  'Orb of Intention',
  'Ancient Orb',
  'Orb of Fusing',
] as const;

const UNIQUES = [
  ['Replica Bloodplay', 'Stiletto'],
  ['Bloodplay', 'Stiletto'],
  ['Replica Leer Cast', 'Festival Mask'],
  ["Replica Alpha's Howl", 'Sinner Tricorne'],
  ['Replica Winterheart', 'Gold Amulet'],
  ["Expedition's End", 'Iron Staff'],
] as const;

const BASES = ['Boom Mace', "Thief's Trinket", 'Honed Cleaver', 'Stiletto'] as const;

export const record = (name: string, bases: readonly string[] = []): ItemName => ({
  name,
  refName: name,
  kind: bases.length > 0 ? 'unique' : 'item',
  tradeTag: null,
  bases,
});

export const gemRecord = (name: string, ...gem: readonly GemKind[]): ItemName => ({
  ...record(name),
  kind: 'gem',
  gem,
});

export const poe2Names = (): readonly ItemName[] => REWARD_NAMES.map((name) => record(name));

export const poe1Names = (): readonly ItemName[] => [
  ...[...CURRENCY_NAMES, ...BASES].map((name) => record(name)),
  ...UNIQUES.map(([name, base]) => record(name, [base])),
];

/** A line of 22 px height whose centre lies at `x`, `y`. */
export const lineAt = (text: string, x: number, y: number): ScreenLine => {
  const w = text.length * 12;
  return { text, x: x - w / 2, y: y - 11, w, h: 22 };
};

/** A row of the reward list: its right edge at `right`. */
export const rewardRow = (text: string, right: number, y: number): ScreenLine =>
  lineAt(text, right - text.length * 6, y);
