// S28 R4a: a PoE1 trade fetch row at the trust boundary: the members the listing input reads, parsed once, and
// `extended.text` (base64 of the plain Ctrl+C copy) decoded strictly: parsePoe1Row, sectionsOf, textOf.
import { Trade2ListingSchema, type ListingId, type Result } from '@exile-workbench/contracts';
import { z } from 'zod';

/** The longest base64 text read; the longest captured one is under 4 KiB. */
const MAX_TEXT = 65_536;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const BREAK = '--------\n';
const NOTE_LINE = /^Note: /;

const ModSchema = z.looseObject({
  name: z.string().exactOptional(),
  tier: z.string().exactOptional(),
  level: z.number().exactOptional(),
  magnitudes: z.array(z.looseObject({ min: z.string(), max: z.string() })).nullable(),
});

const ModLineSchema = z.looseObject({
  description: z.string(),
  domain: z.string().exactOptional(),
  hash: z.string().exactOptional(),
  mods: z.array(ModSchema).exactOptional(),
  flags: z
    .looseObject({ mutated: z.boolean().exactOptional(), vestigial: z.boolean().exactOptional() })
    .exactOptional(),
});

const HashEntrySchema = z.tuple([z.string(), z.array(z.number()).nullable()]);
const modLines = () => z.array(ModLineSchema).exactOptional();

const ItemSchema = z.looseObject({
  baseType: z.string(),
  rarity: z.string().exactOptional(),
  ilvl: z.number(),
  corrupted: z.boolean().exactOptional(),
  duplicated: z.boolean().exactOptional(),
  synthesised: z.boolean().exactOptional(),
  searing: z.boolean().exactOptional(),
  tangled: z.boolean().exactOptional(),
  influences: z.record(z.string(), z.boolean()).exactOptional(),
  implicitMods: modLines(),
  explicitMods: modLines(),
  veiledMods: modLines(),
  extended: z.looseObject({
    text: z.string().max(MAX_TEXT).regex(BASE64),
    hashes: z.record(z.string(), z.array(HashEntrySchema)).exactOptional(),
  }),
});

type Mod = {
  readonly name?: string;
  readonly tier?: string;
  readonly level?: number;
  readonly magnitudes: readonly { readonly min: string; readonly max: string }[] | null;
};

/** A mod line: its description in GGG's `[ref|shown]` markup, its stat hash, its domain and its mods. */
export type Poe1ModLine = {
  readonly description: string;
  readonly domain?: string;
  readonly hash?: string;
  readonly mods?: readonly Mod[];
  readonly flags?: { readonly mutated?: boolean; readonly vestigial?: boolean };
};

export type Poe1ListedItem = {
  readonly baseType: string;
  readonly rarity?: string;
  readonly ilvl: number;
  readonly corrupted?: boolean;
  readonly duplicated?: boolean;
  readonly synthesised?: boolean;
  readonly searing?: boolean;
  readonly tangled?: boolean;
  readonly influences?: Readonly<Record<string, boolean>>;
  readonly implicitMods?: readonly Poe1ModLine[];
  readonly explicitMods?: readonly Poe1ModLine[];
  readonly veiledMods?: readonly Poe1ModLine[];
  /** `extended.hashes`: per domain, the stat id and the places of the mods its line sums. */
  readonly hashes: Readonly<
    Record<string, readonly (readonly [string, readonly number[] | null])[]>
  >;
};

export type Poe1Row = {
  readonly id: ListingId;
  readonly item: Poe1ListedItem;
  /** The plain copy: LF lines, the `Note:` line (the seller's price) out. */
  readonly plainText: string;
};

type Sections = readonly (readonly string[])[];

/** The text's `--------` sections, each its lines: a blank line inside one stays, the break that ends its last is no line. */
export const sectionsOf = (text: string): Sections =>
  text
    .split(BREAK)
    .map((section) => section.replace(/\n$/, '').split('\n'))
    .filter((section) => section.some((line) => line !== ''));

/** The sections as one item text. */
export const textOf = (sections: Sections): string =>
  sections
    .filter((section) => section.length > 0)
    .map((section) => `${section.join('\n')}\n`)
    .join(BREAK);

/** The base64 text as UTF-8, null when its bytes are not exactly that text. */
const decoded = (base64: string): string | null => {
  const bytes = Buffer.from(base64, 'base64');
  const text = bytes.toString('utf8');
  return text !== '' && Buffer.from(text, 'utf8').equals(bytes) ? text : null;
};

const plain = (text: string): string =>
  textOf(
    sectionsOf(text.replaceAll('\r\n', '\n')).map((section) =>
      section.filter((line) => !NOTE_LINE.test(line)),
    ),
  );

type RowRefusal = { readonly kind: 'no-text' | 'unread'; readonly error: string };

const NO_TEXT = {
  ok: false,
  error: { kind: 'no-text', error: 'no readable item text' },
} as const;

const unread = (error: string): Result<never, RowRefusal> => ({
  ok: false,
  error: { kind: 'unread', error },
});

export const parsePoe1Row = (raw: unknown): Result<Poe1Row, RowRefusal> => {
  const row = Trade2ListingSchema.safeParse(raw);
  if (!row.success) {
    return unread('the row is no trade listing');
  }
  const item = ItemSchema.safeParse(row.data.item);
  if (!item.success) {
    const path = item.error.issues[0]?.path.join('.') ?? '';
    return path === 'extended' || path === 'extended.text'
      ? NO_TEXT
      : unread(`item.${path} is not read`);
  }
  const { extended, ...rest } = item.data;
  const text = decoded(extended.text);
  if (text === null) {
    return NO_TEXT;
  }
  return {
    ok: true,
    value: {
      id: row.data.id,
      item: { ...rest, hashes: extended.hashes ?? {} },
      plainText: plain(text),
    },
  };
};
