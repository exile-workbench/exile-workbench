// The my_listing_asks deriver (S12a R15, R35, S9 R24): a shop-watch fetch line at 200 and ok gives one ask row per
// non-null entry, whatever its account or ask, the live ingest and the rebuild alike.
import { z } from 'zod';
import { parseJson } from '@exile-workbench/contracts';
import type { ArchiveRef } from '../archive/types.ts';
import type { Deriver } from '../rebuild/deriver.ts';

/** S28 R3: a game's walk writes its own archive, so one deriver reads both. */
const ORIGINS: readonly string[] = ['shop-watch-poe2', 'shop-watch-poe1'] as const;

/** A my_listing_asks row but `id`. */
export type MyListingAskRow = Readonly<
  Record<'league' | 'listing_id' | 'archive_file', string> &
    Record<'at_ms' | 'archive_offset' | 'archive_length' | 'result_index', number> &
    Record<'account' | 'currency' | 'price_type', string | null> &
    Record<'amount' | 'indexed_at_ms', number | null>
>;

// The fetch record fields the rules read (S3 data), loose so the line's other members pass.
const FetchRecordSchema = z.looseObject({
  kind: z.string(),
  status: z.number().nullable(),
  outcome: z.string(),
  body: z.string().nullable(),
  league: z.string().nullable(),
  ts: z.number(),
  origin: z.string(),
});

const FetchBodySchema = z.looseObject({ result: z.array(z.unknown()) });

// Every member optional and loose: an entry of another shape yields NULL members, never a throw.
const EntrySchema = z.looseObject({
  id: z.string(),
  listing: z
    .looseObject({
      indexed: z.string().optional().catch(undefined),
      account: z
        .looseObject({ name: z.string().optional().catch(undefined) })
        .optional()
        .catch(undefined),
      price: z
        .looseObject({
          type: z.string().optional().catch(undefined),
          amount: z.number().optional().catch(undefined),
          currency: z.string().optional().catch(undefined),
        })
        .nullable()
        .optional()
        .catch(undefined),
    })
    .optional()
    .catch(undefined),
});

const resultOf = (body: string): readonly unknown[] => {
  const parsed = parseJson(body, FetchBodySchema, 'Trade2FetchAnswer');
  return parsed.ok ? parsed.value.result : [];
};

const indexedOf = (indexed: string | undefined): number | null => {
  if (indexed === undefined) {
    return null;
  }
  const ms = Date.parse(indexed);
  return Number.isFinite(ms) ? ms : null;
};

/** R35: `[]` unless a fetch of a shop-watch origin at 200, `ok`, with its league and a body. */
const derive = (input: unknown, ref: ArchiveRef): readonly MyListingAskRow[] => {
  const parsed = FetchRecordSchema.safeParse(input);
  if (!parsed.success) {
    return [];
  }
  const record = parsed.data;
  const { body, league } = record;
  if (
    record.kind !== 'fetch' ||
    !ORIGINS.includes(record.origin) ||
    record.status !== 200 ||
    record.outcome !== 'ok' ||
    body === null ||
    league === null
  ) {
    return [];
  }
  return resultOf(body).flatMap((raw, index) => {
    const entry = EntrySchema.safeParse(raw);
    if (!entry.success) {
      return [];
    }
    const listing = entry.data.listing;
    const price = listing?.price ?? null;
    return [
      {
        league,
        listing_id: entry.data.id,
        at_ms: record.ts,
        account: listing?.account?.name ?? null,
        amount: price?.amount ?? null,
        currency: price?.currency ?? null,
        price_type: price?.type ?? null,
        indexed_at_ms: indexedOf(listing?.indexed),
        archive_file: ref.file,
        archive_offset: ref.offset,
        archive_length: ref.length,
        result_index: index,
      },
    ];
  });
};

export const myListingAsksDeriver: Deriver<MyListingAskRow> = {
  table: 'my_listing_asks',
  streams: ['trade2-fetch', 'trade-fetch'],
  lineIndexColumn: 'result_index',
  lookup: ['league', 'listing_id', 'at_ms'],
  derive,
} as const;
