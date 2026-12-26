// The uniques an unidentified unique can be (S6 R17), as EE2's UnidentifiedResolver lists them from items.ndjson: readUniqueRecords, uniqueCandidates.
import { parseJson, type Result } from '@exile-workbench/contracts';
import { z } from 'zod';
import type { ItemRefusal } from './refusals.ts';
import { readTableLines } from './table-lines.ts';

// Only a unique record carries this member; the parse below decides.
const UNIQUE_MEMBER = '"unique":';
const MAX_CANDIDATES = 20;

const UniqueRecordSchema = z.object({
  refName: z.string(),
  namespace: z.string(),
  unique: z.object({ base: z.string() }),
});

/** A unique record of the items table and the base it rolls on. */
export type UniqueRecord = { readonly refName: string; readonly base: string };

/** A unique's record is one per name and base: Gatecrasher stands on the Sturdy Crossbow and on its Runeforged twin. */
export const uniqueKey = ({ refName, base }: UniqueRecord): string => `${refName}::${base}`;

// The pinned table's fourteen UNIQUE records with no refName (three on Ring), skipped by their base: a record with no
// name is no candidate, so skipping it drops none. A named record that is bad refuses, since skipping it would let
// uniqueCandidates take another unique of its base. Update on a vendor/ee2 bump (aa52f640 dropped the names of
// Aerisvane's Wings, Horns of Bynden, Infernoclasp, Kingsguard and The Dancing Mirage: the nine rows from Plate Belt
// to Runemastered Wayfarer Jacket).
export const KNOWN_UNNAMED_BASES = [
  'no refName on Plate Belt',
  'no refName on Ring',
  'no refName on Burnished Gauntlets',
  'no refName on Runemastered Burnished Gauntlets',
  'no refName on Rusted Greathelm',
  'no refName on Runemastered Rusted Greathelm',
  'no refName on Shaman Mantle',
  'no refName on Runemastered Shaman Mantle',
  'no refName on Full Plate',
  'no refName on Runemastered Full Plate',
  'no refName on Wayfarer Jacket',
  'no refName on Runemastered Wayfarer Jacket',
] as const;

const UnnamedKeySchema = z.looseObject({
  refName: z.never().optional(),
  unique: z.looseObject({ base: z.string() }),
});

export const unnamedKeyOf = (line: string): string | null => {
  const parsed = parseJson(line, UnnamedKeySchema, 'UnnamedUniqueKey');
  return parsed.ok ? `no refName on ${parsed.value.unique.base}` : null;
};

/**
 * Every UNIQUE record of EE2's `items.ndjson`, in table order. A known unnamed record (KNOWN_UNNAMED_BASES) is
 * skipped and logged; any other unique line that is no record, or a table with no good one, refuses.
 */
export const readUniqueRecords = (
  itemsNdjson: string,
  log: (line: string) => void,
): Result<readonly UniqueRecord[], string> => {
  const read = readTableLines(
    itemsNdjson,
    {
      member: UNIQUE_MEMBER,
      schema: UniqueRecordSchema,
      name: 'UniqueRecord',
      kind: 'unique',
      keyOf: unnamedKeyOf,
      known: KNOWN_UNNAMED_BASES,
    },
    log,
  );
  return read.ok
    ? {
        ok: true,
        value: read.value
          .filter((r) => r.namespace === 'UNIQUE')
          .map((r) => ({ refName: r.refName, base: r.unique.base })),
      }
    : read;
};

/** An unidentified unique: its base's refName, its category (EE2 `craftable.category`) and the caller's pick. */
type CandidatesRequest = {
  readonly base: string;
  readonly category: string;
  readonly unidUnique: string | null;
};

/** The one unique the copy is taken as, or the several it can be; both carry the more-uniques warning when the base has over 20. */
export type CandidatesOutcome =
  | { readonly kind: 'taken'; readonly refName: string; readonly warnings: readonly string[] }
  | {
      readonly kind: 'unique-candidates';
      readonly base: string;
      readonly names: readonly string[];
      readonly warnings: readonly string[];
    };

/**
 * The uniques of the base in table order, one per refName, at most 20. One is taken whatever the pick
 * (R15's `names no unique this copy can be` judges a pick against the taken unique), several answer
 * unique-candidates without a pick, a pick among them is taken, any other pick is bad-request; none is not-ported.
 */
export const uniqueCandidates = (
  { base, category, unidUnique }: CandidatesRequest,
  records: readonly UniqueRecord[],
): Result<CandidatesOutcome, ItemRefusal> => {
  const all = [...new Set(records.filter((r) => r.base === base).map((r) => r.refName))];
  const names = all.slice(0, MAX_CANDIDATES);
  const warnings =
    all.length > MAX_CANDIDATES
      ? [`${String(all.length - MAX_CANDIDATES)} more uniques roll on the base`]
      : [];
  const [first] = names;
  if (first === undefined) {
    return {
      ok: false,
      error: {
        reason: 'not-ported',
        error: `item kind not ported: Unidentified Unique ${category}`,
      },
    };
  }
  if (names.length === 1) {
    return { ok: true, value: { kind: 'taken', refName: first, warnings } };
  }
  if (unidUnique === null) {
    return { ok: true, value: { kind: 'unique-candidates', base, names, warnings } };
  }
  return names.includes(unidUnique)
    ? { ok: true, value: { kind: 'taken', refName: unidUnique, warnings } }
    : {
        ok: false,
        error: {
          reason: 'bad-request',
          error: `unidUnique "${unidUnique}" is not one of the uniques of ${base}: ${names.join(', ')}`,
        },
      };
};
