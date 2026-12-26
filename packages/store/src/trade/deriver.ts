// The listing_snapshots deriver (S9 R24, R25, S5 R11): a fetch line at 200 and ok gives one row per entry that extracts, the live ingest and the rebuild alike.
import { z } from 'zod';
import { parseJson } from '@exile-workbench/contracts';
import type { ArchiveRef } from '../archive/types.ts';
import type { Deriver } from '../rebuild/deriver.ts';
import { extractListing, type ExtractedListing } from './extract.ts';

/** A listing_snapshots row but `id`: the entry's scalars, the record's columns and the line's pointer. */
export type ListingRow = ExtractedListing &
  Readonly<
    Record<'league' | 'origin' | 'archive_file', string> &
      Record<'ts' | 'archive_offset' | 'archive_length', number> &
      Record<'query_id', string | null>
  >;

// The fetch record fields the rules read (S3 data), loose so the line's other members pass.
const FetchRecordSchema = z.looseObject({
  kind: z.string(),
  status: z.number().nullable(),
  outcome: z.string(),
  body: z.string().nullable(),
  league: z.string().nullable(),
  ts: z.number(),
  queryId: z.string().nullable(),
  origin: z.string(),
});

// Loose on purpose: entries stay unknown so unknown `*Mods` arrays survive to extraction (S5 R11).
const FetchBodySchema = z.looseObject({ result: z.array(z.unknown()) });

const resultOf = (body: string): readonly unknown[] | null => {
  const parsed = parseJson(body, FetchBodySchema, 'Trade2FetchAnswer');
  return parsed.ok ? parsed.value.result : null;
};

/** S5 R11: only a fetch at 200 and `ok` with a parseable body and its league gives rows, a line the schema refuses none. */
const deriveFetch = (input: unknown, ref: ArchiveRef): readonly ListingRow[] => {
  const parsed = FetchRecordSchema.safeParse(input);
  if (!parsed.success) {
    return [];
  }
  const record = parsed.data;
  const { body, league } = record;
  if (
    record.kind !== 'fetch' ||
    record.status !== 200 ||
    record.outcome !== 'ok' ||
    body === null ||
    league === null
  ) {
    return [];
  }
  const result = resultOf(body) ?? [];
  return result.flatMap((entry, i) => {
    const extracted = extractListing(entry, i);
    return extracted === null
      ? []
      : [
          {
            ...extracted,
            ts: record.ts,
            league,
            query_id: record.queryId,
            origin: record.origin,
            archive_file: ref.file,
            archive_offset: ref.offset,
            archive_length: ref.length,
          },
        ];
  });
};

const EXPORT_STREAM = 'export-pg/listing_snapshots';

// S11 R13: an export-pg line of an old listing_snapshots row, loose so the old row's other columns pass.
const ExportLineSchema = z.looseObject({
  v: z.literal(1),
  table: z.literal('listing_snapshots'),
  row: z.looseObject({ ts: z.number(), league: z.string(), raw: z.string().nullable() }),
});

/** S11 R13: the old row's `raw` is one fetch `result[]` entry, extracted at index 0. NULL, unparsable or unextractable gives none. */
const deriveExport = (input: unknown, ref: ArchiveRef): readonly ListingRow[] => {
  const parsed = ExportLineSchema.safeParse(input);
  const raw = parsed.success ? parsed.data.row.raw : null;
  if (!parsed.success || raw === null) {
    return [];
  }
  const entry = parseJson(raw, z.unknown(), 'export-pg listing_snapshots raw');
  const extracted = entry.ok ? extractListing(entry.value, 0) : null;
  return extracted === null
    ? []
    : [
        {
          ...extracted,
          ts: parsed.data.row.ts,
          league: parsed.data.row.league,
          query_id: null,
          origin: 'export-pg',
          archive_file: ref.file,
          archive_offset: ref.offset,
          archive_length: ref.length,
        },
      ];
};

const derive = (input: unknown, ref: ArchiveRef): readonly ListingRow[] =>
  ref.file.startsWith(`${EXPORT_STREAM}/`) ? deriveExport(input, ref) : deriveFetch(input, ref);

export const listingSnapshotsDeriver: Deriver<ListingRow> = {
  table: 'listing_snapshots',
  // Both games' fetch streams (S22 R7): a game's archive root holds its own alone, an absent one lists empty.
  streams: ['trade2-fetch', 'trade-fetch', EXPORT_STREAM],
  lineIndexColumn: 'result_index',
  lookup: ['league', 'listing_id', 'ts'],
  derive,
} as const;
