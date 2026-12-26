// S42 R34 (Adapter): an item as PoB holds it, as what the item copy writer takes: copyItemOf. A line the copy has no place
// for is an error with the line in it, unless the caller asked to leave it out (R35).
import type { AgentItemKind, Game, Result } from '@exile-workbench/contracts';
import { kindOf, rarityOf, type ItemCopyAsk } from '@exile-workbench/pob';
import type { EquippedItem } from '@exile-workbench/pob/protocol';
import type { itemCopyOf } from '@exile-workbench/trade';

type CopyItem = Parameters<typeof itemCopyOf>[0];

/** The class as GGG names it, where PoB's word for the base is another one. A type with no row is the class itself. */
const CLASSES: Readonly<Record<Game, Readonly<Record<string, string>>>> = {
  poe1: {
    'One Handed Axe': 'One Hand Axe',
    'One Handed Mace': 'One Hand Mace',
    'One Handed Sword': 'One Hand Sword',
    'One Handed Sword: Thrusting': 'Thrusting One Hand Sword',
    'Two Handed Axe': 'Two Hand Axe',
    'Two Handed Mace': 'Two Hand Mace',
    'Two Handed Sword': 'Two Hand Sword',
    'Dagger: Rune Dagger': 'Rune Dagger',
    'Staff: Warstaff': 'Warstaff',
    'Jewel: Abyss': 'Abyss Jewel',
    'Flask: Life': 'Life Flask',
    'Flask: Mana': 'Mana Flask',
    'Flask: Hybrid': 'Hybrid Flask',
    'Flask: Utility': 'Utility Flask',
  },
  poe2: {
    // The game's word for each of the three: PoB 2 tells them apart as types since 4e6c7b154.
    'Tower Shield': 'Shield',
    Targe: 'Shield',
    'Crest Shield': 'Shield',
    'Flask: Life': 'Life Flask',
    'Flask: Mana': 'Mana Flask',
  },
} as const;

const classOf = (game: Game, { type, subType }: EquippedItem): string =>
  CLASSES[game][`${type}: ${subType ?? ''}`] ?? CLASSES[game][type] ?? type;

/** PoB's words for the numbers it writes above an item's lines (`P2:Classes/Item.lua`, BuildRaw), in the games' words. */
const PROPERTY_NAMES: Readonly<Record<string, string>> = {
  Armour: 'Armour',
  Evasion: 'Evasion Rating',
  'Energy Shield': 'Energy Shield',
  Ward: 'Ward',
  'Runic Ward': 'Runic Ward',
  Spirit: 'Spirit',
  'Charm Slots': 'Charm Slots',
} as const;

const PROPERTY = /^(?<name>[A-Z][A-Za-z ]*): (?<value>\d+)$/u;

const propertiesOf = ({ text }: EquippedItem): readonly string[] => {
  const lines = text.split('\n');
  const modsAt = lines.findIndex((line) => line.startsWith('Implicits: '));
  return lines.slice(0, modsAt === -1 ? lines.length : modsAt).flatMap((line) => {
    const { name = '', value = '' } = PROPERTY.exec(line)?.groups ?? {};
    const word = PROPERTY_NAMES[name];
    return word === undefined ? [] : [`${word}: ${value}`];
  });
};

/**
 * A range with the damage a hit does on average. PoB's facts hold the damage a second and no range, and both parsers
 * read nothing of a range but its middle. The two ends are whole numbers in the game, so twice the middle is one too.
 */
const damageLine = (name: string, dps: number, attacks: number): readonly string[] => {
  const both = attacks > 0 ? Math.round((2 * dps) / attacks) : 0;
  const low = Math.floor(both / 2);
  return both === 0 ? [] : [`${name}: ${String(low)}-${String(both - low)}`];
};

const CRIT = {
  poe1: 'Critical Strike Chance',
  poe2: 'Critical Hit Chance',
} as const satisfies Readonly<Record<Game, string>>;

/** Chaos damage is left out: neither parser reads its line. */
const weaponLines = (
  game: Game,
  weapon: NonNullable<EquippedItem['weapon']>,
): readonly string[] => {
  const { physicalDps, elementalDps, attacksPerSecond, critChance } = weapon;
  return [
    ...damageLine('Physical Damage', physicalDps, attacksPerSecond),
    ...damageLine('Elemental Damage', elementalDps, attacksPerSecond),
    ...(critChance > 0 ? [`${CRIT[game]}: ${critChance.toFixed(2)}%`] : []),
    ...(attacksPerSecond > 0 ? [`Attacks per Second: ${attacksPerSecond.toFixed(2)}`] : []),
  ];
};

/**
 * A catalyst raises the lines, and PoB gives them raised. The game's line names which ones, the facts do not, so such a
 * quality is not written. A quality of 0 has no line in the game either.
 */
const CATALYSED = ['Amulet', 'Belt', 'Jewel', 'Quiver', 'Ring'] as const;

const qualityOf = ({ type, quality }: EquippedItem): Pick<CopyItem, 'quality'> =>
  quality === null || quality === 0 || CATALYSED.some((word) => word === type) ? {} : { quality };

/** PoE1's two eldritch influences have no row: the writer has no such state, and their lines stand as implicit ones. */
const INFLUENCES = {
  Shaper: 'shaper',
  Elder: 'elder',
  Crusader: 'crusader',
  Hunter: 'hunter',
  Redeemer: 'redeemer',
  Warlord: 'warlord',
} as const;

const statesOf = ({ states, influences }: EquippedItem): NonNullable<CopyItem['states']> => [
  ...states,
  ...Object.entries(INFLUENCES).flatMap(([word, state]) =>
    influences.includes(word) ? [state] : [],
  ),
];

const socketsOf = ({ sockets }: EquippedItem): Pick<CopyItem, 'sockets'> => {
  const linked = sockets.flatMap((socket) => ('colour' in socket ? [socket] : []));
  if (linked.length > 0) {
    return { sockets: linked };
  }
  return sockets.length === 0 ? {} : { sockets: sockets.length };
};

type KindLine = { readonly kind: AgentItemKind; readonly lines: readonly string[] };

/** The lines that stay, each a modifier of its own, or the first one that has no kind in a copy. */
const keptLines = ({ game, item, leaveOut }: ItemCopyAsk): Result<readonly KindLine[], string> => {
  const kept: KindLine[] = [];
  // PoB keeps a blank line an item text had: it says nothing.
  const said = item.lines.filter(({ text }) => text.trim() !== '' && !leaveOut.includes(text));
  for (const line of said) {
    const kind = kindOf(line, game);
    if (kind === null) {
      const error = `a copy has no place for the ${line.section} line "${line.text}"`;
      return { ok: false, error };
    }
    kept.push({ kind, lines: line.text.split('\n') });
  }
  return { ok: true, value: kept };
};

/** What the copy says above the item's lines. */
const plateOf = ({ game, item, name, base }: ItemCopyAsk) => ({
  game,
  ...(name === '' ? {} : { name }),
  itemClass: classOf(game, item),
  baseType: base,
  ...(item.itemLevel === null ? {} : { itemLevel: item.itemLevel }),
  ...qualityOf(item),
  properties: [
    ...propertiesOf(item),
    ...(item.weapon === null ? [] : weaponLines(game, item.weapon)),
  ],
  ...socketsOf(item),
  states: statesOf(item),
});

export const copyItemOf = (ask: ItemCopyAsk): Result<CopyItem, string> => {
  const rarity = rarityOf(ask.item);
  if (rarity === undefined) {
    return { ok: false, error: `no copy has PoB's rarity "${ask.item.rarity}"` };
  }
  const kept = keptLines(ask);
  if (!kept.ok) {
    return kept;
  }
  const mods = Map.groupBy(kept.value, ({ kind }) => kind);
  return {
    ok: true,
    value: {
      ...plateOf(ask),
      rarity,
      mods: Object.fromEntries([...mods].map(([kind, same]) => [kind, same.map((m) => m.lines)])),
    },
  };
};
