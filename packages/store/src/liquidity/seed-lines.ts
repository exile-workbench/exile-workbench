// S13 R17: the rebuild's seed, the old PoE2 `mod_liquidity` and `liquidity_samples` rows S11 writes raw into the
// archive streams `export-pg/<table>`, one `{ v: 1, table, row }` line per old row with the old column names (plan
// decision P6). Read whole before the rebuild's transaction opens (R16: no await inside it).
import { isUtf8 } from 'node:buffer';
import { z } from 'zod';
import { parseJson, type Result } from '@exile-workbench/contracts';
import { dayOf } from '../archive/day-file.ts';
import type { ArchiveFs } from '../archive/port.ts';
import type { ArchiveReadError } from '../archive/types.ts';

export const SEED_ROWS_STREAM = 'export-pg/mod_liquidity';
export const SEED_SAMPLES_STREAM = 'export-pg/liquidity_samples';

const LF = 0x0a;
const CHUNK_BYTES = 1_048_576;

type SeedRow = {
  readonly league: string;
  readonly category: string;
  readonly statId: string;
  readonly ewma: number;
  readonly samples: number;
  /** Null on an old row that had none: older than any number (R17). */
  readonly updatedAt: number | null;
};

type SeedSample = {
  readonly id: number;
  readonly ts: number;
  readonly league: string;
  readonly category: string;
  readonly statId: string;
  readonly ratio: number;
  readonly totalBefore: number | null;
  readonly totalAfter: number | null;
  readonly accepted: 0 | 1;
};

export type Seed = {
  readonly rows: readonly SeedRow[];
  readonly samples: readonly SeedSample[];
  /** Lines that are not JSON, not `v: 1`, torn, or whose row fails its schema. */
  readonly badLines: number;
  /** R17: rows with a null `drop_ratio_ewma`, skipped. */
  readonly nullRows: number;
};

/** The envelope is loose: S11 may add members, the reader reads only `table` and `row`. */
const LineSchema = z.looseObject({ v: z.literal(1), table: z.string(), row: z.unknown() });

const category = z
  .string()
  .nullable()
  .transform((value) => value ?? '');
const flag = z
  .union([z.boolean(), z.literal(0), z.literal(1)])
  .transform((value) => (value === true || value === 1 ? 1 : 0));

const RowSchema = z.looseObject({
  league: z.string(),
  category,
  stat_id: z.string(),
  drop_ratio_ewma: z.number().nullable(),
  samples: z.number().int(),
  updated_at: z.number().nullable().optional(),
});

const SampleSchema = z.looseObject({
  id: z.number().int(),
  ts: z.number(),
  league: z.string(),
  category,
  stat_id: z.string(),
  ratio: z.number(),
  total_before: z.number().int().nullable().optional(),
  total_after: z.number().int().nullable().optional(),
  accepted: flag,
});

/** A scan or a parse step's items with the lines it refused (`bad`) and the null-ewma rows it skipped (`nulls`). */
type Scanned<T> = { readonly items: T[]; readonly bad: number; readonly nulls: number };

type LineOutcome =
  | { readonly kind: 'bad' }
  | { readonly kind: 'blank' }
  | { readonly kind: 'row'; readonly row: unknown };

const ioError = (file: string, error: unknown): ArchiveReadError => {
  const code =
    error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : '';
  const message = error instanceof Error ? error.message : String(error);
  return { code: 'store.read', detail: `${file}: ${code} ${message}`.trim() };
};

const ioFailure = (file: string, error: unknown): Result<never, ArchiveReadError> => ({
  ok: false,
  error: ioError(file, error),
});

/** Code-unit order, the order of a bare `.sort()` on strings and independent of the machine locale. */
const compareOrdinal = (a: string, b: string): number => {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
};

/** Null for bytes that are not UTF-8: a bad line. */
const utf8Of = (bytes: Uint8Array): string | null =>
  isUtf8(bytes) ? new TextDecoder('utf-8').decode(bytes) : null;

/** Every line of `file` as UTF-8 text, the torn tail (bytes after the last LF) included as a line. */
const linesOf = async (
  fs: ArchiveFs,
  file: string,
  yieldMacrotask: () => Promise<void>,
): Promise<(string | null)[]> => {
  const { size } = await fs.stat(file);
  const parts: Uint8Array[] = [];
  for (let offset = 0; offset < size;) {
    const range = await fs.readRange(file, offset, CHUNK_BYTES);
    if (range.length === 0) {
      break;
    }
    parts.push(range);
    offset += range.length;
    await yieldMacrotask();
  }
  const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  const lines: (string | null)[] = [];
  for (let start = 0; start < bytes.length;) {
    const lf = bytes.indexOf(LF, start);
    const end = lf === -1 ? bytes.length : lf;
    lines.push(utf8Of(bytes.subarray(start, end)));
    start = end + 1;
  }
  return lines;
};

/** One archive line: its `row` when it is a `v: 1` line of `table`, blank when empty, bad otherwise. */
const lineOutcome = (text: string | null, table: string): LineOutcome => {
  if (text === null) {
    return { kind: 'bad' };
  }
  if (text.trim() === '') {
    return { kind: 'blank' };
  }
  const line = parseJson(text, LineSchema, 'SeedLine');
  return line.ok && line.value.table === table
    ? { kind: 'row', row: line.value.row }
    : { kind: 'bad' };
};

/** Each archive line's `row` for `source.table`, a refused line counted bad. */
const rowsOf = async (
  opts: { readonly fs: ArchiveFs; readonly yieldMacrotask: () => Promise<void> },
  source: { readonly stream: string; readonly table: string },
): Promise<Scanned<unknown>> => {
  // S18 compacts closed days into `<day>.parquet` beside the JSONL: only day files are seed lines.
  const names = (await opts.fs.list(source.stream))
    .filter((name) => dayOf(name) !== null)
    .sort(compareOrdinal);
  const outcomes: LineOutcome[] = [];
  for (const name of names) {
    for (const text of await linesOf(opts.fs, `${source.stream}/${name}`, opts.yieldMacrotask)) {
      outcomes.push(lineOutcome(text, source.table));
    }
  }
  return {
    items: outcomes.flatMap((outcome) => (outcome.kind === 'row' ? [outcome.row] : [])),
    bad: outcomes.filter((outcome) => outcome.kind === 'bad').length,
    nulls: 0,
  };
};

/** R17: per key the largest `updated_at` wins (null is older than any number, the later line wins a tie). */
const seedRowsOf = (raw: readonly unknown[]): Scanned<SeedRow> => {
  const byKey = new Map<string, SeedRow>();
  let bad = 0;
  let nulls = 0;
  for (const value of raw) {
    const parsed = RowSchema.safeParse(value);
    if (!parsed.success) {
      bad += 1;
      continue;
    }
    const row = parsed.data;
    if (row.drop_ratio_ewma === null) {
      nulls += 1;
      continue;
    }
    const seed: SeedRow = {
      league: row.league,
      category: row.category,
      statId: row.stat_id,
      ewma: row.drop_ratio_ewma,
      samples: row.samples,
      updatedAt: row.updated_at ?? null,
    };
    const key = JSON.stringify([seed.league, seed.category, seed.statId]);
    const held = byKey.get(key);
    const heldAt = held?.updatedAt ?? Number.NEGATIVE_INFINITY;
    if (held === undefined || (seed.updatedAt ?? Number.NEGATIVE_INFINITY) >= heldAt) {
      byKey.set(key, seed);
    }
  }
  return { items: [...byKey.values()], bad, nulls };
};

/** One sample per old id, the later line wins a repeat, in old id order. */
const seedSamplesOf = (raw: readonly unknown[]): Scanned<SeedSample> => {
  const byId = new Map<number, SeedSample>();
  let bad = 0;
  for (const value of raw) {
    const parsed = SampleSchema.safeParse(value);
    if (!parsed.success) {
      bad += 1;
      continue;
    }
    const s = parsed.data;
    byId.set(s.id, {
      id: s.id,
      ts: s.ts,
      league: s.league,
      category: s.category,
      statId: s.stat_id,
      ratio: s.ratio,
      totalBefore: s.total_before ?? null,
      totalAfter: s.total_after ?? null,
      accepted: s.accepted,
    });
  }
  return { items: [...byId.values()].sort((a, b) => a.id - b.id), bad, nulls: 0 };
};

/** The whole seed, or the archive read error that stops the rebuild. Absent streams are an empty seed. */
export const readSeed = async (opts: {
  readonly fs: ArchiveFs;
  readonly yieldMacrotask: () => Promise<void>;
}): Promise<Result<Seed, ArchiveReadError>> => {
  let rawRows: Scanned<unknown>;
  let rawSamples: Scanned<unknown>;
  try {
    rawRows = await rowsOf(opts, { stream: SEED_ROWS_STREAM, table: 'mod_liquidity' });
    rawSamples = await rowsOf(opts, { stream: SEED_SAMPLES_STREAM, table: 'liquidity_samples' });
  } catch (error) {
    return ioFailure('export-pg', error);
  }
  const rows = seedRowsOf(rawRows.items);
  const samples = seedSamplesOf(rawSamples.items);
  const badLines = rawRows.bad + rawSamples.bad + rows.bad + samples.bad;
  return {
    ok: true,
    value: { rows: rows.items, samples: samples.items, badLines, nullRows: rows.nulls },
  };
};
