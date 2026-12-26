// Listing extraction (S5 R11, data listing_snapshots): one fetch answer entry read member by member into its row's scalars.
import type { Insertable } from 'kysely';
import type { TradeDb } from './listings.ts';

/** The row values one `result[i]` entry gives. The record's columns and the pointer come from ingest. */
export type ExtractedListing = Required<
  Omit<
    Insertable<TradeDb['listing_snapshots']>,
    | 'id'
    | 'ts'
    | 'league'
    | 'query_id'
    | 'origin'
    | 'archive_file'
    | 'archive_offset'
    | 'archive_length'
  >
>;

type JsonObject = Readonly<Record<string, unknown>>;

// R11: S1 owns this order, other `*Mods` arrays follow in key order.
const KNOWN_MOD_KEYS: readonly string[] = [
  'explicitMods',
  'implicitMods',
  'enchantMods',
  'runeMods',
] as const;
const MODS_SUFFIX = 'Mods';
// data: `flags` leaves out the two members every listed item carries.
const NOT_FLAGS: readonly string[] = ['identified', 'verified'] as const;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const objectAt = (from: JsonObject | null, key: string): JsonObject | null => {
  const value = from?.[key];
  return isObject(value) ? value : null;
};

const textAt = (from: JsonObject | null, key: string): string | null => {
  const value = from?.[key];
  return typeof value === 'string' ? value : null;
};

// An ISO 8601 date and time with `Z` or an offset: `Date.parse` alone takes `foo 1` and reads a zone-less time as local.
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/u;

/** TS-DATA-10: an instant is epoch ms. Any other text is NULL, the verbatim text stays in the archive line. */
const instantAt = (from: JsonObject | null, key: string): number | null => {
  const text = textAt(from, key);
  const ms = text === null || !ISO_INSTANT.test(text) ? Number.NaN : Date.parse(text);
  return Number.isSafeInteger(ms) ? ms : null;
};

const numberAt = (from: JsonObject | null, key: string): number | null => {
  const value = from?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
};

/** STRICT INTEGER columns refuse a fraction: one would cost the whole fetch op its rows (R7). */
const integerAt = (from: JsonObject | null, key: string): number | null => {
  const value = numberAt(from, key);
  return value !== null && Number.isSafeInteger(value) ? value : null;
};

const booleanAt = (from: JsonObject | null, key: string): number | null => {
  const value = from?.[key];
  if (typeof value !== 'boolean') {
    return null;
  }
  return value ? 1 : 0;
};

/** data: 1 for an object, 0 for null or false, NULL when absent (or any other value). */
const sellerOnline = (account: JsonObject | null): number | null => {
  if (account === null || !('online' in account)) {
    return null;
  }
  const online = account['online'];
  if (isObject(online)) {
    return 1;
  }
  return online === null || online === false ? 0 : null;
};

const ordinal = (a: string, b: string): number => {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
};

const flagsOf = (item: JsonObject | null): string => {
  const names =
    item === null
      ? []
      : Object.keys(item).filter((key) => item[key] === true && !NOT_FLAGS.includes(key));
  return JSON.stringify(names.toSorted(ordinal));
};

const modOf = (mod: unknown): { name: string | null; tier: string | null } => {
  const from = isObject(mod) ? mod : null;
  return { name: textAt(from, 'name'), tier: textAt(from, 'tier') };
};

/** One mod line. A PoE1 string line keeps its text, its other members are null. */
const modLineOf = (kind: string, line: unknown): object => {
  if (typeof line === 'string') {
    return { kind, hash: null, text: line, mods: null };
  }
  const from = isObject(line) ? line : null;
  const mods = from?.['mods'];
  return {
    kind,
    hash: textAt(from, 'hash'),
    text: textAt(from, 'description'),
    mods: Array.isArray(mods) ? mods.map(modOf) : null,
  };
};

const modKeysOf = (item: JsonObject): readonly string[] => {
  const arrays = Object.keys(item).filter(
    (key) => key.endsWith(MODS_SUFFIX) && Array.isArray(item[key]),
  );
  const known = KNOWN_MOD_KEYS.filter((key) => arrays.includes(key));
  const others = arrays.filter((key) => !KNOWN_MOD_KEYS.includes(key)).toSorted(ordinal);
  return [...known, ...others];
};

const modLinesOf = (item: JsonObject | null): string => {
  if (item === null) {
    return '[]';
  }
  const lines = modKeysOf(item).flatMap((key) => {
    const value = item[key];
    const kind = key.slice(0, -MODS_SUFFIX.length);
    return Array.isArray(value) ? value.map((line) => modLineOf(kind, line)) : [];
  });
  return JSON.stringify(lines);
};

/**
 * The row values of `result[i]`, or null when the entry gives no row: a `null` entry (edges) or one
 * without a string `id`, whose NOT NULL `listing_id` would refuse the fetch op's every row (R7).
 */
export const extractListing = (entry: unknown, i: number): ExtractedListing | null => {
  if (!isObject(entry)) {
    return null;
  }
  const listingId = textAt(entry, 'id');
  if (listingId === null) {
    return null;
  }
  const listing = objectAt(entry, 'listing');
  const price = objectAt(listing, 'price');
  const account = objectAt(listing, 'account');
  const item = objectAt(entry, 'item');
  return {
    listing_id: listingId,
    price_amount: numberAt(price, 'amount'),
    price_currency: textAt(price, 'currency'),
    price_type: textAt(price, 'type'),
    indexed_at: instantAt(listing, 'indexed'),
    account_name: textAt(account, 'name'),
    seller_online: sellerOnline(account),
    base_type: textAt(item, 'baseType'),
    name: textAt(item, 'name'),
    type_line: textAt(item, 'typeLine'),
    rarity: textAt(item, 'rarity'),
    frame_type: integerAt(item, 'frameType'),
    ilvl: integerAt(item, 'ilvl'),
    identified: booleanAt(item, 'identified'),
    flags: flagsOf(item),
    mod_lines: modLinesOf(item),
    result_index: i,
  };
};
