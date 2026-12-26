// S34 R18: a PoE1 ask's `item` (GGG's item object) read as the old door read it (`old: AgentPriceRoutes.cs:734-745`,
// `ItemShell.cs:100-125`): the rarity first, then each member's JSON kind, then D8's refusals, then the mod lines by kind.
// Nothing is rendered to text: the read item is the JSON's own members. readPoe1ItemJson.
import type { Result } from '@exile-workbench/contracts';

/** A mod line's kind, as the old shell named it (`ItemShell.cs:70-81`). */
type Poe1ItemModKind = 'enchant' | 'implicit' | 'explicit' | 'fractured' | 'crafted';

/** The GGG item as the door read it: its rarity, influences and mod lines by kind, the object itself kept whole. */
export type Poe1ItemJson = {
  readonly rarity: 'magic' | 'rare';
  readonly influences: readonly string[];
  readonly mods: readonly { readonly kind: Poe1ItemModKind; readonly lines: readonly string[] }[];
  readonly item: Readonly<Record<string, unknown>>;
};

/** The texts after `bad agent price: `, quoted from `agent-price-item.json` `errors` and `ItemShell.cs:54-61`. */
const ITEM_JSON_TEXT = {
  notRare: 'not a rare item',
  veiled: 'veiled mods need itemText',
  unidentified: 'unidentified item',
  synthesised: 'synthesised item needs itemText (Advanced Mod Descriptions)',
  badJson: 'bad item JSON: ',
} as const;

const MOD_ARRAYS = [
  ['enchantMods', 'enchant'],
  ['implicitMods', 'implicit'],
  ['explicitMods', 'explicit'],
] as const;
/** An explicit entry's `flags` member that turns it into another kind. */
const FLAG_KINDS: Readonly<Record<string, Poe1ItemModKind>> = Object.freeze({
  fractured: 'fractured',
  crafted: 'crafted',
});
/** GGG's influence keys, in the order the old shell wrote their lines. */
const INFLUENCES: readonly string[] = Object.freeze([
  'shaper',
  'elder',
  'crusader',
  'hunter',
  'redeemer',
  'warlord',
]);
/** The flags a pre-3.9 shaped or elder item still carries beside `influences`. */
const LEGACY_INFLUENCES: readonly string[] = Object.freeze(['shaper', 'elder']);
const MAX_INFLUENCES = 2;

type Json = Readonly<Record<string, unknown>>;
type Read<T> = Result<T, string>;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** An absent member and a JSON null read as absent. */
const absent = (value: unknown): boolean => value === undefined || value === null;

const arrayOf = (value: unknown, entry: (e: unknown) => boolean): boolean =>
  absent(value) || (Array.isArray(value) && value.every(entry));

const kindIs = (o: Json, name: string, check: (v: unknown) => boolean): boolean =>
  absent(o[name]) || check(o[name]);

const isProperty = (p: unknown): boolean =>
  isObject(p) &&
  kindIs(p, 'name', (v) => typeof v === 'string') &&
  kindIs(p, 'displayMode', (v) => typeof v === 'number') &&
  arrayOf(p['values'], (pair) => Array.isArray(pair) && typeof pair[0] === 'string');

const isSocket = (s: unknown): boolean =>
  isObject(s) &&
  kindIs(s, 'group', (v) => typeof v === 'number') &&
  kindIs(s, 'sColour', (v) => typeof v === 'string');

const isMod = (m: unknown): boolean =>
  typeof m === 'string' || (isObject(m) && kindIs(m, 'flags', isObject));

/** The first member read whose JSON kind is wrong (`ItemShell.cs:207-219`), or null. */
const malformedMember = (item: Json): string | null => {
  if (!kindIs(item, 'influences', isObject)) {
    return 'influences';
  }
  if (!arrayOf(item['properties'], isProperty)) {
    return 'properties';
  }
  if (!arrayOf(item['sockets'], isSocket)) {
    return 'sockets';
  }
  return (
    Object.keys(item).find((name) => name.endsWith('Mods') && !arrayOf(item[name], isMod)) ?? null
  );
};

const flag = (item: Json, name: string): boolean | null => {
  const value = item[name];
  return typeof value === 'boolean' ? value : null;
};

/** `influences`' true members in document order, then the legacy flags; an unknown key or more than two refuse. */
const influencesOf = (item: Json): Read<readonly string[]> => {
  const declared = isObject(item['influences']) ? item['influences'] : {};
  const keys = Object.keys(declared).filter((key) => declared[key] === true);
  keys.push(...LEGACY_INFLUENCES.filter((key) => flag(item, key) === true && !keys.includes(key)));
  const unknown = keys.find((key) => !INFLUENCES.includes(key));
  if (unknown !== undefined) {
    return { ok: false, error: `influence "${unknown}" not supported (item JSON)` };
  }
  return keys.length > MAX_INFLUENCES
    ? { ok: false, error: `${String(keys.length)} influences not supported (item JSON)` }
    : { ok: true, value: keys };
};

/** An entry's kind: its array's, turned by a `flags` member set true (explicit entries only). */
const kindOf = (key: string, arrayKind: Poe1ItemModKind, mod: unknown): Read<Poe1ItemModKind> => {
  const flags = isObject(mod) && isObject(mod['flags']) ? mod['flags'] : {};
  let kind = arrayKind;
  for (const name of Object.keys(flags).filter((n) => flags[n] === true)) {
    const flagged = FLAG_KINDS[name];
    if (arrayKind !== 'explicit' || flagged === undefined) {
      return { ok: false, error: `${key} flag "${name}" not supported (item JSON)` };
    }
    kind = flagged;
  }
  return { ok: true, value: kind };
};

const textOf = (mod: unknown): string => {
  if (typeof mod === 'string') {
    return mod;
  }
  const description = isObject(mod) ? mod['description'] : undefined;
  return typeof description === 'string' ? description : '';
};

/** The mod lines by kind; a non-empty `*Mods` array of a kind the door cannot read refuses, never skipped. */
const modsOf = (item: Json): Read<Poe1ItemJson['mods']> => {
  const known: readonly string[] = MOD_ARRAYS.map(([key]) => key);
  const unknown = Object.keys(item).find((name) => {
    const value = item[name];
    return (
      name.endsWith('Mods') && !known.includes(name) && Array.isArray(value) && value.length > 0
    );
  });
  if (unknown !== undefined) {
    return { ok: false, error: `${unknown} not supported (item JSON)` };
  }
  const mods: { kind: Poe1ItemModKind; lines: readonly string[] }[] = [];
  for (const [key, arrayKind] of MOD_ARRAYS) {
    const entries: unknown = item[key];
    for (const mod of Array.isArray(entries) ? entries : []) {
      const kind = kindOf(key, arrayKind, mod);
      if (!kind.ok) {
        return kind;
      }
      const text = textOf(mod);
      if (text === '') {
        return { ok: false, error: `a ${key} entry carries no text` };
      }
      // A multi-line mod arrives as one text.
      mods.push({ kind: kind.value, lines: text.split('\n') });
    }
  }
  return { ok: true, value: mods };
};

/** The read item, or the text after `bad agent price: ` that refuses it, in the old door's order. */
export const readPoe1ItemJson = (item: Json): Read<Poe1ItemJson> => {
  const frameType = item['frameType'];
  // The rarity before the shell: an item out of scope answers D5's text, never a shell refusal.
  if (frameType !== 1 && frameType !== 2) {
    return { ok: false, error: ITEM_JSON_TEXT.notRare };
  }
  const malformed = malformedMember(item);
  if (malformed !== null) {
    return { ok: false, error: `${ITEM_JSON_TEXT.badJson}${malformed}` };
  }
  const veiled = item['veiledMods'];
  if (Array.isArray(veiled) && veiled.length > 0) {
    return { ok: false, error: ITEM_JSON_TEXT.veiled };
  }
  if (flag(item, 'identified') === false) {
    return { ok: false, error: ITEM_JSON_TEXT.unidentified };
  }
  if (flag(item, 'synthesised') === true) {
    return { ok: false, error: ITEM_JSON_TEXT.synthesised };
  }
  const influences = influencesOf(item);
  if (!influences.ok) {
    return influences;
  }
  const mods = modsOf(item);
  if (!mods.ok) {
    return mods;
  }
  return {
    ok: true,
    value: {
      rarity: frameType === 1 ? 'magic' : 'rare',
      influences: influences.value,
      mods: mods.value,
      item,
    },
  };
};
