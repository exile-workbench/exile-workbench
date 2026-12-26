// S13 R34: what a fetched trade2 listing carries for the count oracle: its hashed stat ids and its best roll per id
// (`Ladder/Suggest/CountOracle.cs:146-310`, the PoE2 domains `ListingModDomains.cs:22-30`).
import { z } from 'zod';

/** The PoE2 payload's hashed domains. */
export const HASHED_DOMAINS = [
  'explicit',
  'implicit',
  'fractured',
  'desecrated',
  'crafted',
  'enchant',
] as const;
/** Each also counts as its `explicit.` twin (the query folds the crafting types into explicit). */
const ALIASED = ['fractured', 'desecrated', 'crafted'] as const;
/** R34: the arrays a roll is read from. No `runeMods` (#541): a rune is a socketed addition, not the item's roll. */
const READ_ARRAYS = ['explicitMods', 'implicitMods', 'enchantMods', 'veiledMods'] as const;

/** R39's reader as the oracle reads it: the pseudo ids it folds, a listing's folded total, the sign of a line. */
export type PseudoReader = {
  readonly folds: ReadonlySet<string>;
  readonly totalOf: (listing: ListingLike, id: string) => number | null;
  readonly flips: (id: string, description: string) => boolean;
};

/** A fetched listing, or the bare `{ item }` a fixture case holds: only `item` is read. */
export type ListingLike = { readonly item?: unknown };

const HashEntrySchema = z.tuple([z.string()], z.unknown());
const ItemSchema = z.looseObject({
  extended: z
    .looseObject({ hashes: z.record(z.string(), z.unknown()).optional() })
    .optional()
    .catch(undefined),
});
const ModSchema = z.looseObject({ hash: z.string().optional(), description: z.unknown() });

const NUMBER = /-?\d+(?:\.\d+)?/g;

/** The old `RollOfDescription` (`Store/Fingerprint.cs:49`): the line's number, two numbers read as their mean. */
export const rollOfLine = (description: string): number | null => {
  const found = description.match(NUMBER) ?? [];
  const [first, second] = found.map(Number);
  if (first === undefined) {
    return null;
  }
  return found.length === 2 && second !== undefined ? (first + second) / 2 : first;
};

export const domainOf = (id: string): string => {
  const dot = id.indexOf('.');
  return dot < 0 ? id : id.slice(0, dot);
};

/** `fractured.stat_N` -> `explicit.stat_N`; null for an id of no aliased domain. */
const explicitTwinOf = (id: string): string | null => {
  const domain = domainOf(id);
  return domain.length < id.length && ALIASED.some((aliased) => aliased === domain)
    ? `explicit${id.slice(domain.length)}`
    : null;
};

const itemOf = (listing: ListingLike): z.infer<typeof ItemSchema> | null => {
  const parsed = ItemSchema.safeParse(listing.item);
  return parsed.success ? parsed.data : null;
};

/** Every stat id `item.extended.hashes` names (each entry `[id, indexes]`), an aliased id as its twin too. */
export const hashedIds = (listing: ListingLike): ReadonlySet<string> => {
  const ids = new Set<string>();
  const hashes = itemOf(listing)?.extended?.hashes ?? {};
  for (const domain of Object.values(hashes)) {
    const entries: readonly unknown[] = Array.isArray(domain) ? domain : [];
    for (const entry of entries) {
      const parsed = HashEntrySchema.safeParse(entry);
      if (parsed.success) {
        const [id] = parsed.data;
        ids.add(id);
        const twin = explicitTwinOf(id);
        if (twin !== null) {
          ids.add(twin);
        }
      }
    }
  }
  return ids;
};

/** `String(mod?.description ?? '')`. */
const descriptionOf = (description: unknown): string => {
  if (description === null || description === undefined) {
    return '';
  }
  return typeof description === 'string' ? description : JSON.stringify(description);
};

type Line = { readonly id: string; readonly roll: number };

/** One mod object's id (a leading `stat.` dropped) and its roll at trade's sign, or null. */
const lineOf = (mod: unknown, reader: PseudoReader | null): Line | null => {
  const parsed = ModSchema.safeParse(mod);
  const hash = parsed.success ? (parsed.data.hash ?? '') : '';
  if (hash === '' || !parsed.success) {
    return null;
  }
  const id = hash.startsWith('stat.') ? hash.slice('stat.'.length) : hash;
  const description = descriptionOf(parsed.data.description);
  const roll = rollOfLine(description);
  if (roll === null) {
    return null;
  }
  return { id, roll: reader?.flips(id, description) === true ? -roll : roll };
};

const linesOf = (listing: ListingLike, reader: PseudoReader | null): Line[] => {
  const item = itemOf(listing);
  if (item === null) {
    return [];
  }
  return READ_ARRAYS.flatMap((key) => {
    const array: unknown = item[key];
    return Array.isArray(array) ? array.map((mod: unknown) => lineOf(mod, reader)) : [];
  }).filter((line) => line !== null);
};

/** The explicit family a line feeds, and whether it came from an aliased domain. */
const familyOf = (id: string): { readonly family: string; readonly aliased: boolean } | null => {
  const twin = explicitTwinOf(id);
  if (twin !== null) {
    return { family: twin, aliased: true };
  }
  return domainOf(id) === 'explicit' ? { family: id, aliased: false } : null;
};

/**
 * R34: the best (largest) roll per id over the read arrays, negated where `reader.flips` says trade indexes the line
 * negated, unsigned with no reader. An aliased roll is summed into its `explicit.` twin with the twin's own rolls.
 */
export const bestRolls = (
  listing: ListingLike,
  reader: PseudoReader | null,
): ReadonlyMap<string, number> => {
  const rolls = new Map<string, number>();
  const families = new Map<string, { sum: number; aliased: boolean }>();
  for (const { id, roll } of linesOf(listing, reader)) {
    rolls.set(id, Math.max(rolls.get(id) ?? Number.NEGATIVE_INFINITY, roll));
    const fed = familyOf(id);
    if (fed !== null) {
      const seen = families.get(fed.family) ?? { sum: 0, aliased: false };
      families.set(fed.family, { sum: seen.sum + roll, aliased: seen.aliased || fed.aliased });
    }
  }
  // A family of plain explicit rolls alone keeps its best roll, as every other id does.
  for (const [family, { sum, aliased }] of families) {
    if (aliased) {
      rolls.set(family, sum);
    }
  }
  return rolls;
};
