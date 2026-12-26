// S42 R34, S34 R24: an item as one advanced item copy, the text both games' parsers read: itemCopyOf, and copyOf, the
// filters door's numbered copy of its ask.
import { AGENT_ITEM_KINDS } from '@exile-workbench/contracts';
import type {
  AgentItemFiltersRequest,
  AgentItemKind,
  Game,
  Result,
} from '@exile-workbench/contracts';

const SECTION_END = '--------';
const SEPARATOR = `\n${SECTION_END}\n`;
const RARITY = { normal: 'Normal', magic: 'Magic', rare: 'Rare', unique: 'Unique' } as const;
/** A rare copy names itself on its own line; the name never reaches a filter. */
const RARE_NAME = 'Agent Item';

export type Mod = {
  readonly index: number;
  readonly kind: AgentItemKind;
  readonly lines: readonly string[];
};

/** The order an advanced copy lists its sections in (`spec-crossbow-all-modifier-types.txt`), the answer's too. */
const KIND_ORDER: readonly AgentItemKind[] = [
  'enchant',
  'rune',
  'implicit',
  'fractured',
  'explicit',
  'desecrated',
  'crafted',
  'mutated',
] as const;

const SECTIONS = [
  ['enchant'],
  ['rune'],
  ['implicit'],
  ['fractured', 'explicit', 'desecrated', 'crafted', 'mutated'],
] as const satisfies readonly (readonly AgentItemKind[])[];

/** The granted skill section stands after the enchant, rune and implicit sections. */
const SKILL_AFTER = 3;

/** What the copy's form depends on: a unique writes unique modifiers, each game its own crafted and implicit forms. */
export type CopyStyle = {
  readonly rarity: AgentItemFiltersRequest['rarity'];
  readonly game: Game;
  /** What stands after the type of a named mod in its header. */
  readonly label: (mod: Mod) => string;
};

/** EE2's `GRANTS_SKILL` (`ee2: renderer/public/data/en/client_strings.js:87`). */
const GRANTS_SKILL = 'Grants Skill: ';

/**
 * A PoE2 granted skill, whatever kind the ask names it: the game writes it in a section of its own with no
 * header (`spec-crossbow-all-modifier-types.txt`), and only there EE2 reads it as a skill (`ee2: Parser.ts:1216-1231, 1311`).
 */
const isGrantedSkill = (mod: Mod, style: CopyStyle): boolean =>
  style.game === 'poe2' && mod.lines.every((l) => l.startsWith(GRANTS_SKILL));

export const nameOf = (mod: Mod): string => `m${String(mod.index)}`;

/** A named mod's `{ }` header; null = the kind is written as bare lines with its ending (enchant, rune, a skill). */
export const headerOf = (mod: Mod, style: CopyStyle): string | null => {
  const named = (what: string): string => `{ ${what}${style.label(mod)} }`;
  if (isGrantedSkill(mod, style)) {
    return null;
  }
  switch (mod.kind) {
    case 'enchant':
    case 'rune':
      return null;
    case 'implicit':
      return '{ Implicit Modifier }';
    case 'fractured':
      return named('Fractured Prefix Modifier');
    case 'desecrated':
      return named('Desecrated Prefix Modifier');
    case 'mutated':
      return '{ Unique Modifier }';
    case 'crafted':
      // PoE1 writes a bench mod's own header (`rung0.json`); PoE2 has none, its line carries the ending.
      return style.game === 'poe1'
        ? named('Master Crafted Prefix Modifier')
        : named('Prefix Modifier');
    case 'explicit':
      return named(style.rarity === 'unique' ? 'Unique Modifier' : 'Prefix Modifier');
  }
};

/** Each line's ending by kind; PoE1 also ends an implicit line ` (implicit)` and writes no `(crafted)`. */
const ENDING = {
  enchant: ' (enchant)',
  rune: ' (rune)',
  crafted: ' (crafted)',
  implicit: '',
  explicit: '',
  fractured: '',
  desecrated: '',
  mutated: '',
} as const satisfies Record<AgentItemKind, string>;

const endingOf = (kind: AgentItemKind, game: Game): string => {
  if (game === 'poe1' && (kind === 'implicit' || kind === 'crafted')) {
    return kind === 'implicit' ? ' (implicit)' : '';
  }
  return ENDING[kind];
};

const sectionOf = (mods: readonly Mod[], style: CopyStyle): string =>
  mods
    .flatMap((mod) => {
      const header = headerOf(mod, style);
      const lines = mod.lines.map((l) => `${l}${endingOf(mod.kind, style.game)}`);
      return header === null ? lines : [header, ...lines];
    })
    .join('\n');

/** The door's style: a mod the game names carries its number, by which a stat's source names give the mod back. */
export const styleOf = (request: AgentItemFiltersRequest): CopyStyle => ({
  rarity: request.rarity,
  game: request.game ?? 'poe1',
  label: (mod) =>
    request.rarity === 'unique' && mod.kind === 'explicit' ? '' : ` "${nameOf(mod)}" (Tier: 1)`,
});

/** The nameplate's name line: a rare's own or a placeholder, a unique's name; none for a normal or magic item. */
const nameLineOf = (request: Pick<AgentItemFiltersRequest, 'rarity' | 'name'>) => {
  if (request.rarity === 'rare') {
    return request.name ?? RARE_NAME;
  }
  return request.rarity === 'unique' ? request.name : undefined;
};

type Plate = Pick<AgentItemFiltersRequest, 'rarity' | 'name'> & {
  readonly classWord: string;
  readonly base: string;
};

const plateOf = (plate: Plate): string => {
  const name = nameLineOf(plate);
  return [
    `Item Class: ${plate.classWord}`,
    `Rarity: ${RARITY[plate.rarity]}`,
    ...(name === undefined ? [] : [name]),
    plate.base,
  ].join('\n');
};

/** The mods of every kind, numbered in copy order. */
export const modsOf = (mods: AgentItemFiltersRequest['mods']): Mod[] =>
  KIND_ORDER.flatMap((kind) => (mods[kind] ?? []).map((lines) => ({ kind, lines }))).map(
    (m, index) => ({ ...m, index }),
  );

/** The mods' sections, one per kind in copy order. */
const modSectionsOf = (mods: readonly Mod[], style: CopyStyle): string[] => {
  const skills = mods.filter((m) => isGrantedSkill(m, style));
  const rest = mods.filter((m) => !isGrantedSkill(m, style));
  // A copy writes enchant, rune and implicit lines in a section each, a granted skill in its own, every other
  // modifier in one section.
  const groups = SECTIONS.map((kinds) => rest.filter((m) => kinds.some((k) => k === m.kind)));
  return [...groups.slice(0, SKILL_AFTER), skills, ...groups.slice(SKILL_AFTER)]
    .filter((ofKinds) => ofKinds.length > 0)
    .map((ofKinds) => sectionOf(ofKinds, style));
};

/** `Fractured Item`, the last section of an item with a fractured mod. */
const fracturedOf = (mods: readonly Mod[]): string[] =>
  mods.some((m) => m.kind === 'fractured') ? ['Fractured Item'] : [];

/** The door's copy of its ask: the nameplate, one section per kind in copy order, then `Corrupted`. */
export const copyOf = (request: AgentItemFiltersRequest, mods: readonly Mod[]): string => {
  const plate = { ...request, classWord: request.category ?? '', base: request.baseType ?? '' };
  const { game = 'poe1', corrupted } = request;
  return [
    plateOf(plate),
    ...modSectionsOf(mods, styleOf(request)),
    // Both parsers show the constant rolls of a corrupted unique, and the price check sends them.
    ...stateSectionsOf({ game, states: corrupted === true ? ['corrupted'] : [] }),
    ...fracturedOf(mods),
  ].join(SEPARATOR);
};

/** What a copy can say of an item beside its lines; `STATES` holds which game has which. */
export type CopyState =
  | 'corrupted'
  | 'twice-corrupted'
  | 'mirrored'
  | 'unmodifiable'
  | 'sanctified'
  | 'split'
  | 'synthesised'
  | 'shaper'
  | 'elder'
  | 'crusader'
  | 'hunter'
  | 'redeemer'
  | 'warlord';

/**
 * The states a copy names in a section of their own, in the order of the recorded copies (`rung0.json`). Two influences
 * share one section: APT reads a single one (`apt: Parser.ts` parseInfluence). PoE2 has no split or influenced item.
 */
const STATES: Readonly<Record<Game, readonly Partial<Record<CopyState, string>>[]>> = {
  poe1: [
    { unmodifiable: 'Unmodifiable' },
    { 'twice-corrupted': 'Twice Corrupted' },
    { corrupted: 'Corrupted' },
    { mirrored: 'Mirrored' },
    { split: 'Split' },
    {
      shaper: 'Shaper Item',
      elder: 'Elder Item',
      crusader: 'Crusader Item',
      hunter: 'Hunter Item',
      redeemer: 'Redeemer Item',
      warlord: 'Warlord Item',
    },
    { synthesised: 'Synthesised Item' },
  ],
  poe2: [
    { unmodifiable: 'Unmodifiable' },
    { 'twice-corrupted': 'Twice Corrupted' },
    { corrupted: 'Corrupted' },
    { mirrored: 'Mirrored' },
    { sanctified: 'Sanctified' },
  ],
} as const;

/** A PoE1 socket; neighbours of one `group` are linked. */
export type CopySocket = { readonly colour: string; readonly group: number };

/**
 * An item as its copy needs it: the filters door's ask, widened. The runes are the lines of `mods.rune`, for the game
 * writes no rune's name. A mod's line is written as given, so a roll's range survives when the caller has one.
 */
export type CopyItem = Pick<AgentItemFiltersRequest, 'rarity' | 'name' | 'mods'> & {
  readonly game: Game;
  /** The class in the singular, as GGG's class property names it: `Body Armour`, `Quarterstaff`, `Life Flask`. */
  readonly itemClass: string;
  readonly baseType: string;
  readonly itemLevel?: number;
  readonly quality?: number;
  /**
   * The lines of the property section beside the quality, as the game writes them (`Armour: 154 (augmented)`). APT reads the
   * quality only beside one of them, and tells by them which of two bases of one name (Two-Toned Boots) this is.
   */
  readonly properties?: readonly string[];
  /** PoE2: how many rune sockets. PoE1: each socket. */
  readonly sockets?: number | readonly CopySocket[];
  readonly states?: readonly CopyState[];
};

/** The classes the game writes otherwise than with an `s` (game-data's `listingTextOf` holds them too: trade cannot import it). */
const CLASS_WORDS: Readonly<Record<string, string>> = {
  Boots: 'Boots',
  Focus: 'Foci',
  Gloves: 'Gloves',
  Quarterstaff: 'Quarterstaves',
  Staff: 'Staves',
  Tablet: 'Tablet',
  'Tower Shield': 'Shields',
  Warstaff: 'Warstaves',
} as const;

/** The classes whose quality line names the modifiers it raises (`Quality (Attack Modifiers): +20% (augmented)`). */
const CATALYST_CLASSES = {
  poe1: ['Amulet', 'Belt', 'Quiver', 'Ring'],
  poe2: ['Amulet', 'Jewel', 'Ring'],
} as const satisfies Record<Game, readonly string[]>;

/** The names the game gives a veiled mod: APT throws on one with none (`apt: Parser.ts` parseStatsFromMod). */
const VEILED_NAMES: Readonly<Record<string, string>> = {
  'Veiled Prefix': 'Veiled',
  'Veiled Suffix': 'of the Veil',
} as const;

const QUALITY = 'Quality: ';
const SYNTHESISED = 'Synthesised ';
const SOCKET_COLOUR = /^[RGBWAD]$/u;
const KIND_ENDING =
  / \((?:implicit|enchant|rune|added rune|scourge|crafted|fractured|desecrated)\)$/u;

const isOneLine = (text: string): boolean => text.trim() !== '' && !/[\r\n]/u.test(text);

const isCount = (n: number | undefined): boolean =>
  n === undefined || (Number.isSafeInteger(n) && n >= 0);

/** A line the parsers would take for a header, a section's end or a line of another kind. */
const isForeign = (line: string): boolean =>
  !isOneLine(line) || line.startsWith('{') || line === SECTION_END || KIND_ENDING.test(line);

const refusedMod = ({ game, mods }: CopyItem): string | null => {
  const kinds: readonly string[] = AGENT_ITEM_KINDS[game];
  for (const { kind, lines } of modsOf(mods)) {
    if (!kinds.includes(kind)) {
      return `${game} has no ${kind} line: ${lines.join(' / ')}`;
    }
    const line = lines.length === 0 ? '' : lines.find(isForeign);
    if (line !== undefined) {
      return `no ${kind} line of a copy: ${JSON.stringify(line)}`;
    }
  }
  return null;
};

const refusedPlate = ({ itemClass, baseType, name, rarity }: CopyItem): string | null => {
  const bad = [itemClass, baseType, name ?? baseType].find((text) => !isOneLine(text));
  if (bad !== undefined) {
    return `no nameplate line: ${JSON.stringify(bad)}`;
  }
  if (rarity === 'unique') {
    return name === undefined ? `a unique ${baseType} with no name` : null;
  }
  // A normal and a magic copy have one name line, and the parsers find the base in it.
  return rarity !== 'rare' && name?.includes(baseType) === false
    ? `the name ${name} does not hold its base ${baseType}`
    : null;
};

const refusedSockets = ({ game, sockets }: CopyItem): string | null => {
  if (sockets === undefined) {
    return null;
  }
  if (typeof sockets === 'number') {
    return game === 'poe2' && isCount(sockets) ? null : `no ${game} sockets: ${String(sockets)}`;
  }
  const bad = sockets.find((s) => game === 'poe2' || !SOCKET_COLOUR.test(s.colour));
  return bad === undefined ? null : `no ${game} socket: ${JSON.stringify(bad.colour)}`;
};

const refusedProperties = ({
  game,
  itemClass,
  quality,
  properties = [],
}: CopyItem): string | null => {
  const bad = properties.find((line) => isForeign(line) || line.startsWith(QUALITY));
  if (bad !== undefined) {
    return `no property line: ${JSON.stringify(bad)}`;
  }
  const catalysts: readonly string[] = CATALYST_CLASSES[game];
  return quality !== undefined && catalysts.includes(itemClass)
    ? `the quality of a ${itemClass} names the modifiers it raises: ${String(quality)}% has to come as a property line`
    : null;
};

const refusedRest = (item: CopyItem): string | null => {
  const { game, itemLevel, quality, states = [] } = item;
  if (!isCount(itemLevel) || !isCount(quality)) {
    return `no item level or quality: ${String(itemLevel)}, ${String(quality)}`;
  }
  const known: readonly string[] = STATES[game].flatMap((section) => Object.keys(section));
  const unknown = states.find((state) => !known.includes(state));
  return unknown === undefined ? null : `${game} has no state ${unknown}`;
};

const socketText = (sockets: number | readonly CopySocket[]): string =>
  typeof sockets === 'number'
    ? 'S '.repeat(sockets)
    : sockets
        .map(({ colour, group }, i) => `${colour}${sockets[i + 1]?.group === group ? '-' : ' '}`)
        .join('');

/** The base line: a normal and a magic item's whole name; both parsers cut `Synthesised ` off a synthesised item's. */
const baseLineOf = ({ rarity, name, baseType, states = [] }: CopyItem): string => {
  const line = rarity === 'rare' || rarity === 'unique' ? baseType : (name ?? baseType);
  return states.includes('synthesised') && !line.startsWith(SYNTHESISED)
    ? `${SYNTHESISED}${line}`
    : line;
};

const stateSectionsOf = ({ game, states = [] }: Pick<CopyItem, 'game' | 'states'>): string[] => {
  const given: readonly string[] = states;
  return STATES[game]
    .map((section) =>
      Object.entries(section)
        .filter(([state]) => given.includes(state))
        .map(([, line]) => line)
        .join('\n'),
    )
    .filter((section) => section !== '');
};

const veiledNameOf = ({ lines }: Mod): string => {
  const name = VEILED_NAMES[lines[0] ?? ''];
  return name === undefined ? '' : ` "${name}"`;
};

/**
 * The item as the game's own advanced copy, or the first thing it holds that a copy has no place for: nothing is left
 * out in silence. No tier and no mod name is written (a made-up tier would move the price), and every affix reads as a
 * prefix: `CopyItem` tells neither.
 */
export const itemCopyOf = (item: CopyItem): Result<string, string> => {
  const error =
    refusedPlate(item) ??
    refusedMod(item) ??
    refusedProperties(item) ??
    refusedSockets(item) ??
    refusedRest(item);
  if (error !== null) {
    return { ok: false, error };
  }
  const mods = modsOf(item.mods);
  const sockets = socketText(item.sockets ?? 0);
  const properties = [
    ...(item.quality === undefined ? [] : [`${QUALITY}+${String(item.quality)}% (augmented)`]),
    ...(item.properties ?? []),
  ];
  const classWord = CLASS_WORDS[item.itemClass] ?? `${item.itemClass}s`;
  const sections = [
    plateOf({ ...item, classWord, base: baseLineOf(item) }),
    ...(properties.length === 0 ? [] : [properties.join('\n')]),
    ...(sockets === '' ? [] : [`Sockets: ${sockets}`]),
    ...(item.itemLevel === undefined ? [] : [`Item Level: ${String(item.itemLevel)}`]),
    ...modSectionsOf(mods, { rarity: item.rarity, game: item.game, label: veiledNameOf }),
    ...stateSectionsOf(item),
    ...fracturedOf(mods),
  ];
  return { ok: true, value: sections.join(SEPARATOR) };
};
