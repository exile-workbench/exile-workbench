// The stream line reader (S18 R11): every readable line of a stream's days in day order, from a fresh Parquet day or else the JSONL, in batches of at most one chunk.
import { join } from 'node:path';
import { dayOf } from '../archive/day-file.ts';
import type { ArchiveFs } from '../archive/port.ts';
import type { StoreClocks } from '../deps.ts';
import type { GradingDb } from '../duckdb/open.ts';
import { readLinesPaced } from '../rebuild/chunks.ts';
import { parquetSourceBytes, sqlPath } from './compact.ts';

// As readLinesPaced's chunk: a Parquet day is read in offset ranges of this many JSONL bytes.
const RANGE_BYTES = 1_048_576;

/** A line with its JSONL pointer: a Parquet file is never a pointer target (R11). */
export type StreamLine = { readonly file: string; readonly offset: number; readonly text: string };

export type StreamLinesOptions = {
  readonly db: GradingDb;
  readonly archiveRoot: string;
  readonly stream: string;
  readonly fs: ArchiveFs;
  readonly clocks: StoreClocks;
  readonly yieldMacrotask: () => Promise<void>;
  readonly onLines: (lines: readonly StreamLine[]) => void | Promise<void>;
};

const ordinal = (a: string, b: string): number => {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
};

const fromParquet = async (opts: StreamLinesOptions, day: string, size: number): Promise<void> => {
  const file = `${opts.stream}/${day}.jsonl`;
  const parquet = sqlPath(join(opts.archiveRoot, opts.stream, `${day}.parquet`));
  for (let lo = 0; lo < size; lo += RANGE_BYTES) {
    const rows = await opts.db.all<{ offset: number; line: string }>(
      `SELECT "offset", line FROM read_parquet(${parquet}) WHERE "offset" >= $1 AND "offset" < $2 ORDER BY "offset"`,
      [lo, lo + RANGE_BYTES],
    );
    if (rows.length > 0) {
      await opts.onLines(rows.map((r) => ({ file, offset: r.offset, text: r.line })));
    }
    await opts.yieldMacrotask();
  }
};

const fromJsonl = async (opts: StreamLinesOptions, day: string): Promise<void> => {
  const file = `${opts.stream}/${day}.jsonl`;
  const answer = await readLinesPaced({
    fs: opts.fs,
    file,
    clocks: opts.clocks,
    yieldMacrotask: opts.yieldMacrotask,
    stopped: () => false,
    onLines: async (lines) =>
      opts.onLines(lines.map((l) => ({ file, offset: l.ref.offset, text: l.text }))),
  });
  if (typeof answer === 'object' && !answer.ok) {
    throw new Error(`${file}: ${answer.error.detail}`, { cause: answer.error });
  }
};

/** R11: a day reads from `<day>.parquet` when its `ew.source_bytes` equals the JSONL size, else from the JSONL, counting `stale` for a Parquet passed over. */
export const streamLines = async (
  opts: StreamLinesOptions,
): Promise<{ readonly stale: number }> => {
  const names = await opts.fs.list(opts.stream);
  const days = names.flatMap((n) => {
    const day = dayOf(n);
    return day === null ? [] : [day];
  });
  let stale = 0;
  for (const day of days.toSorted(ordinal)) {
    const size = (await opts.fs.stat(`${opts.stream}/${day}.jsonl`)).size;
    const hasParquet = names.includes(`${day}.parquet`);
    const bytes = hasParquet
      ? await parquetSourceBytes(opts.db, join(opts.archiveRoot, opts.stream, `${day}.parquet`))
      : null;
    if (bytes === size) {
      await fromParquet(opts, day, size);
    } else {
      stale += hasParquet ? 1 : 0;
      await fromJsonl(opts, day);
    }
  }
  return { stale };
};
