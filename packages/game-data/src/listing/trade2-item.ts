// The strict schema of a trade2 PoE2 fetch row's item over the members the recorded rows carry (the shape lists
// of `test/fixtures/poe2/listings/SOURCE.md`, then the 1690 listings of 13.12.2026 and the 16222 archived 21-25.12.2026),
// and parseListingRow, which reads `id` and `listing.price` through the contract's Trade2ListingSchema first. An item member no row
// carried refuses: it may be a state the item text would have to name. What no line of the text is written from
// (`socketedItems`, `extended`'s computed numbers) is not checked.
import {
  Trade2ListingSchema,
  type ListingId,
  type Result,
  type Trade2ListingOffer,
} from '@exile-workbench/contracts';
import { z } from 'zod';

/** A property or requirement value: the shown text and its display colour index. */
const ValueSchema = z.tuple([z.string(), z.number()]);

export const PropertySchema: z.ZodType<Property> = z.strictObject({
  name: z.string(),
  values: z.array(ValueSchema),
  displayMode: z.number(),
  type: z.number().exactOptional(),
});

// An enchant and some uniques carry their ends as numbers.
const RangeEndSchema = z.union([z.string(), z.number().transform(String)]);
const MagnitudeSchema = z.strictObject({ min: RangeEndSchema, max: RangeEndSchema });

/** One mod of a line: its tier's roll ranges, and the affix name, tier and level where GGG sends them. */
const ModSchema = z.strictObject({
  name: z.string().exactOptional(),
  tier: z.string().exactOptional(),
  level: z.number().exactOptional(),
  magnitudes: z.array(MagnitudeSchema),
});

const DOMAINS = [
  'implicit',
  'explicit',
  'crafted',
  'desecrated',
  'fractured',
  'sanctum',
  'enchant',
  'rune',
] as const;

const FlagsSchema = z.strictObject({
  crafted: z.boolean().exactOptional(),
  desecrated: z.boolean().exactOptional(),
  // These two change no word of the copy: such a line is searched by its text like the rest.
  breach: z.boolean().exactOptional(),
  forgemark: z.boolean().exactOptional(),
  forgemarked: z.boolean().exactOptional(),
  fractured: z.boolean().exactOptional(),
  mutated: z.boolean().exactOptional(),
});

/** A PoE2 mod line: the description in GGG's `[ref|shown]` markup, its stat hash and its mods (a line two mods add up to names both, a rune line none). */
const ModLineSchema = z.strictObject({
  description: z.string(),
  domain: z.enum(DOMAINS),
  hash: z.string(),
  flags: FlagsSchema.exactOptional(),
  mods: z.array(ModSchema).min(1).exactOptional(),
});

const modLines = () => z.array(ModLineSchema).exactOptional();

/** Some rows send a rune's line with its words alone. */
const runeLines = () =>
  z.array(ModLineSchema.partial({ domain: true, hash: true })).exactOptional();

/** An unrevealed modifier: `Prefix02`, or its affix in words with `Prefix02` as the `image`. */
const VeiledSchema = z.strictObject({
  description: z.string(),
  image: z.string().exactOptional(),
  flags: z.strictObject({ veiled: z.boolean() }).exactOptional(),
});

/** What the site adds up for the search that found the row (`Sum: 0.7461`): no line of the item, so none is written. */
const SearchSumSchema = z.looseObject({ domain: z.literal('pseudo') });

export const SocketSchema: z.ZodType<Socket> = z.strictObject({
  group: z.number(),
  type: z.string(),
});

/** `extended.hashes`: per domain, the stat id of its k-th line and the places of the line's mods on the item (null for a skill, a rune). */
const HashEntrySchema = z.tuple([z.string(), z.array(z.number()).nullable()]);

const ExtendedSchema = z.looseObject({
  hashes: z.record(z.string(), z.array(HashEntrySchema)).exactOptional(),
});

const GrantedSkillSchema = z.strictObject({
  name: z.string(),
  values: z.array(ValueSchema),
  displayMode: z.number(),
  // Absent on a shield's or a spear's own skill (`Raise Shield`).
  domain: z.string().exactOptional(),
  hash: z.string().exactOptional(),
  icon: z.string(),
});

type Value = readonly [string, number];
type Property = {
  readonly name: string;
  readonly values: readonly Value[];
  readonly displayMode: number;
  readonly type?: number;
};
type Socket = { readonly group: number; readonly type: string };
/** One mod of a line: its tier's roll ranges, and the affix name, tier and level where GGG sends them. */
type Trade2Mod = {
  readonly name?: string;
  readonly tier?: string;
  readonly level?: number;
  readonly magnitudes: readonly { readonly min: string; readonly max: string }[];
};
/** A PoE2 mod line: the description in GGG's `[ref|shown]` markup, its stat hash and its mods. */
type Trade2ModLineRow = {
  readonly description: string;
  readonly domain: (typeof DOMAINS)[number];
  readonly hash: string;
  readonly flags?: {
    readonly crafted?: boolean;
    readonly desecrated?: boolean;
    readonly breach?: boolean;
    readonly forgemark?: boolean;
    readonly forgemarked?: boolean;
    readonly fractured?: boolean;
    readonly mutated?: boolean;
  };
  readonly mods?: readonly Trade2Mod[];
};
type HashEntry = readonly [string, readonly number[] | null];
/** The fetch row's `item` as the recorded rows carry it. */
type Trade2ItemRow = {
  readonly realm: string;
  readonly verified: boolean;
  readonly w: number;
  readonly h: number;
  readonly icon: string;
  readonly league: string;
  readonly id: string;
  readonly name: string;
  readonly typeLine: string;
  readonly baseType: string;
  readonly rarity: string;
  readonly ilvl: number;
  readonly identified: boolean;
  readonly unidentifiedTier?: number;
  readonly isRelic?: boolean;
  readonly sanctified?: boolean;
  readonly corrupted?: boolean;
  readonly desecrated?: boolean;
  readonly duplicated?: boolean;
  readonly forgemarked?: boolean;
  readonly fractured?: boolean;
  readonly mutated?: boolean;
  readonly unmodifiable?: boolean;
  readonly note?: string;
  readonly sockets?: readonly Socket[];
  readonly socketedItems?: readonly unknown[];
  readonly properties?: readonly Property[];
  readonly requirements?: readonly Property[];
  readonly grantedSkills?: readonly {
    readonly name: string;
    readonly values: readonly Value[];
    readonly displayMode: number;
    readonly domain?: string;
    readonly hash?: string;
    readonly icon: string;
  }[];
  readonly implicitMods?: readonly Trade2ModLineRow[];
  readonly explicitMods?: readonly Trade2ModLineRow[];
  readonly enchantMods?: readonly Trade2ModLineRow[];
  readonly runeMods?: readonly Pick<Trade2ModLineRow, 'description'>[];
  readonly pseudoMods?: readonly unknown[];
  /** An unrevealed modifier: `Prefix02`, or `Prefix Modifier "Veiled"`. */
  readonly veiledMods?: readonly { readonly description: string }[];
  /** A charm's effect lines. */
  readonly utilityMods?: readonly string[];
  /** The passives an enchant allocates, each named by its `enchantMods` line. */
  readonly notableProperties?: readonly unknown[];
  readonly iconTierText?: string;
  readonly descrText?: string;
  readonly flavourText?: readonly string[];
  readonly frameType: number;
  readonly frameTypeId: string;
  readonly extended?: {
    readonly hashes?: Readonly<Record<string, readonly HashEntry[]>>;
  };
};

/** The fetch row's `item`, strict: an unknown member fails naming its path. */
export const Trade2ItemSchema: z.ZodType<Trade2ItemRow> = z.strictObject({
  realm: z.string(),
  verified: z.boolean(),
  w: z.number(),
  h: z.number(),
  icon: z.string(),
  league: z.string(),
  id: z.string(),
  name: z.string(),
  typeLine: z.string(),
  baseType: z.string(),
  rarity: z.string(),
  ilvl: z.number(),
  identified: z.boolean(),
  unidentifiedTier: z.number().exactOptional(),
  isRelic: z.boolean().exactOptional(),
  sanctified: z.boolean().exactOptional(),
  corrupted: z.boolean().exactOptional(),
  desecrated: z.boolean().exactOptional(),
  duplicated: z.boolean().exactOptional(),
  forgemarked: z.boolean().exactOptional(),
  fractured: z.boolean().exactOptional(),
  mutated: z.boolean().exactOptional(),
  unmodifiable: z.boolean().exactOptional(),
  note: z.string().exactOptional(),
  sockets: z.array(SocketSchema).exactOptional(),
  socketedItems: z.array(z.unknown()).exactOptional(),
  properties: z.array(PropertySchema).exactOptional(),
  requirements: z.array(PropertySchema).exactOptional(),
  grantedSkills: z.array(GrantedSkillSchema).exactOptional(),
  implicitMods: modLines(),
  explicitMods: modLines(),
  enchantMods: modLines(),
  runeMods: runeLines(),
  pseudoMods: z.array(SearchSumSchema).exactOptional(),
  veiledMods: z.array(VeiledSchema).exactOptional(),
  utilityMods: z.array(z.string()).exactOptional(),
  notableProperties: z.array(z.unknown()).exactOptional(),
  iconTierText: z.string().exactOptional(),
  descrText: z.string().exactOptional(),
  flavourText: z.array(z.string()).exactOptional(),
  frameType: z.number(),
  frameTypeId: z.string(),
  extended: ExtendedSchema.exactOptional(),
});

/** A parsed fetch row: the contract's loose `listing` (seller and shop members vary by status and method), a strict `item`. */
export type Trade2ListingRow = {
  readonly id: ListingId;
  readonly listing: Trade2ListingOffer;
  readonly item: Trade2ItemRow;
};

/** The first issue of a refused row: its member path (dots, `[i]` for an index) and zod's message. */
type RowIssue = { readonly path: string; readonly message: string };

const pathOf = (path: readonly PropertyKey[]): string =>
  path.reduce<string>((out, key) => {
    if (typeof key === 'number') {
      return `${out}[${String(key)}]`;
    }
    return out === '' ? String(key) : `${out}.${String(key)}`;
  }, '');

const firstIssue = (error: z.ZodError, under: readonly PropertyKey[]): RowIssue => {
  const [issue] = error.issues;
  if (issue === undefined) {
    return { path: '', message: 'refused' };
  }
  // An unknown member names its own path, not its parent's.
  const extra = issue.code === 'unrecognized_keys' ? issue.keys[0] : undefined;
  const path = extra === undefined ? issue.path : [...issue.path, extra];
  return { path: pathOf([...under, ...path]), message: issue.message };
};

/** Parses a fetch row: the contract's Trade2Listing (the id, `listing.price`, the loose listing), then its item by `schema`. */
export const parseRowWith = <T>(
  raw: unknown,
  schema: z.ZodType<T>,
): Result<Pick<Trade2ListingRow, 'id' | 'listing'> & { readonly item: T }, RowIssue> => {
  const row = Trade2ListingSchema.safeParse(raw);
  if (!row.success) {
    return { ok: false, error: firstIssue(row.error, []) };
  }
  const item = schema.safeParse(row.data.item);
  if (!item.success) {
    return { ok: false, error: firstIssue(item.error, ['item']) };
  }
  return { ok: true, value: { id: row.data.id, listing: row.data.listing, item: item.data } };
};

/** Parses the fetch row of an item with a rarity. */
export const parseListingRow = (raw: unknown): Result<Trade2ListingRow, RowIssue> =>
  parseRowWith(raw, Trade2ItemSchema);
