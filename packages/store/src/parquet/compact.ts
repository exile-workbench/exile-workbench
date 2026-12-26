// Parquet compaction (S18 R9, R10): each closed JSONL day becomes `<day>.parquet` beside it, a derived line store (offset, length, line) rebuilt when its source size moved.
// eslint-disable-next-line no-restricted-imports -- R9 sweeps stale .parquet.tmp files and renames a finished Parquet over the old one, beside the JSONL the ArchiveFs port reads
import { readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { ArchiveFs } from '../archive/port.ts';
import type { StoreClocks } from '../deps.ts';
import type { GradingDb } from '../duckdb/open.ts';
import { readLinesPaced } from '../rebuild/chunks.ts';
import { closedDays, streamFolders } from './closed.ts';

/** R10: no new day starts once a run has read this many JSONL bytes. */
export const CAP_BYTES = 268_435_456;

const GAP_CHUNK = 1_048_576;
const LF = 0x0a;
const TABLE = 'ew_lines';

export type CompactCounts = {
  readonly compacted: number;
  readonly upToDate: number;
  readonly deferred: number;
  readonly failed: number;
  readonly skippedLines: number;
};

export type CompactOptions = {
  readonly db: GradingDb;
  /** The absolute `archive/poe2` folder `fs` is rooted at. */
  readonly archiveRoot: string;
  readonly nowMs: number;
  readonly capBytes: number;
  readonly fs: ArchiveFs;
  readonly clocks: StoreClocks;
  readonly yieldMacrotask: () => Promise<void>;
};

/** A path as DuckDB's SQL text takes it: forward slashes, quotes doubled. Paths are the archive's own, never user input. */
export const sqlPath = (path: string): string =>
  `'${path.replaceAll('\\', '/').replaceAll("'", "''")}'`;

/** The archive's files relative to `root`, with `/`. */
const archiveFiles = async (root: string): Promise<readonly string[]> => {
  try {
    const entries = await readdir(root, { recursive: true, withFileTypes: true });
    return entries
      .filter((e) => e.isFile())
      .map((e) =>
        join(e.parentPath, e.name)
          .slice(root.length + 1)
          .replaceAll('\\', '/'),
      );
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }
};

/** An unreadable or absent Parquet is rebuilt (R9) or passed over (R11): never an error of the run. */
const unreadable = (): null => null;

/** The `ew.source_bytes` of a Parquet file, null when it is absent or unreadable. */
export const parquetSourceBytes = async (db: GradingDb, file: string): Promise<number | null> => {
  try {
    const rows = await db.all<{ v: string }>(
      `SELECT decode(value) AS v FROM parquet_kv_metadata(${sqlPath(file)}) WHERE decode(key) = 'ew.source_bytes'`,
    );
    const bytes = Number(rows[0]?.v ?? Number.NaN);
    return Number.isFinite(bytes) ? bytes : null;
  } catch {
    return unreadable();
  }
};

type DayJob = { readonly stream: string; readonly day: string };

const dayJobs = (files: readonly string[], nowMs: number): readonly DayJob[] => {
  const jobs: DayJob[] = [];
  for (const stream of streamFolders(files)) {
    const names = files
      .filter((f) => f.startsWith(`${stream}/`) && !f.slice(stream.length + 1).includes('/'))
      .map((f) => f.slice(stream.length + 1));
    jobs.push(...closedDays(names, nowMs).map((day) => ({ stream, day })));
  }
  return jobs.toSorted((a, b) => {
    if (a.day !== b.day) {
      return a.day < b.day ? -1 : 1;
    }
    return a.stream < b.stream ? -1 : 1;
  });
};

/** LF-terminated lines plus a torn tail in [start, end) of `file`, read in 1 MiB ranges. */
const gapLines = async (
  fs: ArchiveFs,
  gap: { readonly file: string; readonly start: number; readonly end: number },
): Promise<number> => {
  const { file, start, end } = gap;
  let lines = 0;
  let tail = false;
  for (let at = start; at < end; at += GAP_CHUNK) {
    const bytes = await fs.readRange(file, at, Math.min(GAP_CHUNK, end - at));
    for (const b of bytes) {
      if (b === LF) {
        lines += 1;
        tail = false;
      } else {
        tail = true;
      }
    }
  }
  return lines + (tail ? 1 : 0);
};

type Loaded = { readonly lines: number; readonly skipped: number };

/** Appends the day's readable lines into `ew_lines` one paced chunk at a time and counts the gap lines (R9). */
const loadDay = async (opts: CompactOptions, file: string, size: number): Promise<Loaded> => {
  await opts.db.run(`DROP TABLE IF EXISTS ${TABLE}`);
  await opts.db.run(`CREATE TABLE ${TABLE} ("offset" BIGINT, length INTEGER, line VARCHAR)`);
  let lines = 0;
  let skipped = 0;
  let next = 0;
  const answer = await readLinesPaced({
    fs: opts.fs,
    file,
    clocks: opts.clocks,
    yieldMacrotask: opts.yieldMacrotask,
    stopped: () => false,
    onLines: async (batch) => {
      for (const line of batch) {
        skipped += await gapLines(opts.fs, { file, start: next, end: line.ref.offset });
        next = line.ref.offset + line.ref.length + 1;
      }
      lines += batch.length;
      await opts.db.appendRows(
        TABLE,
        ['offset', 'length', 'line'],
        batch.map((l) => [l.ref.offset, l.ref.length, l.text]),
      );
    },
  });
  if (typeof answer === 'object' && !answer.ok) {
    throw new Error(`${file}: ${answer.error.detail}`);
  }
  skipped += await gapLines(opts.fs, { file, start: next, end: size });
  return { lines, skipped };
};

const metadata = (day: string, size: number, loaded: Loaded): string =>
  [
    `'ew.v': '1'`,
    `'ew.source': '${day}.jsonl'`,
    `'ew.source_bytes': '${String(size)}'`,
    `'ew.lines': '${String(loaded.lines)}'`,
    `'ew.skipped': '${String(loaded.skipped)}'`,
  ].join(', ');

type DayOutcome = 'compacted' | 'failed';

/** R9: any error removes the tmp, keeps an older Parquet and counts failed: the next run tries again. */
const failedDay = async (
  tmp: string,
): Promise<{ readonly outcome: DayOutcome; readonly skipped: number }> => {
  await rm(tmp, { force: true });
  return { outcome: 'failed', skipped: 0 };
};

/** Writes `<day>.parquet.tmp`, checks its row count against the lines, then renames it over `<day>.parquet`. */
const compactDay = async (
  opts: CompactOptions,
  job: DayJob,
  size: number,
): Promise<{ readonly outcome: DayOutcome; readonly skipped: number }> => {
  const final = join(opts.archiveRoot, job.stream, `${job.day}.parquet`);
  const tmp = `${final}.tmp`;
  try {
    const loaded = await loadDay(opts, `${job.stream}/${job.day}.jsonl`, size);
    await opts.db.run(
      `COPY ${TABLE} TO ${sqlPath(tmp)} (FORMAT parquet, COMPRESSION zstd, KV_METADATA {${metadata(job.day, size, loaded)}})`,
    );
    const back = await opts.db.all<{ n: number }>(
      `SELECT count(*) AS n FROM read_parquet(${sqlPath(tmp)})`,
    );
    if (back[0]?.n !== loaded.lines) {
      await rm(tmp, { force: true });
      return { outcome: 'failed', skipped: 0 };
    }
    await rename(tmp, final);
    return { outcome: 'compacted', skipped: loaded.skipped };
  } catch {
    return await failedDay(tmp);
  } finally {
    await opts.db.run(`DROP TABLE IF EXISTS ${TABLE}`);
  }
};

/** R9, R10: sweeps stale tmp files, then compacts closed days oldest first (day, then stream) until the read cap. */
export const compactArchive = async (opts: CompactOptions): Promise<CompactCounts> => {
  const files = await archiveFiles(opts.archiveRoot);
  for (const file of files.filter((f) => f.endsWith('.parquet.tmp'))) {
    await rm(join(opts.archiveRoot, file), { force: true });
  }
  const counts = { compacted: 0, upToDate: 0, deferred: 0, failed: 0, skippedLines: 0 };
  let read = 0;
  for (const job of dayJobs(files, opts.nowMs)) {
    const size = (await opts.fs.stat(`${job.stream}/${job.day}.jsonl`)).size;
    const final = join(opts.archiveRoot, job.stream, `${job.day}.parquet`);
    if ((await parquetSourceBytes(opts.db, final)) === size) {
      counts.upToDate += 1;
    } else if (read >= opts.capBytes) {
      counts.deferred += 1;
    } else {
      read += size;
      const done = await compactDay(opts, job, size);
      counts[done.outcome] += 1;
      counts.skippedLines += done.skipped;
    }
  }
  return counts;
};
