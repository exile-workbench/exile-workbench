// Verify from the archive (S9 R26): per deriver and per day file, the derived row count minus the store-rejected lines' rows against the table's count, read-only, no lock.
import { join } from 'node:path';
import { z } from 'zod';
import { parseJson, type Game } from '@exile-workbench/contracts';
import { createNodeArchiveFs } from '../archive/node-fs.ts';
import type { ArchiveFs } from '../archive/port.ts';
import type { StoreClocks, StoreLogger } from '../deps.ts';
import { openReadOnly } from '../open-read-only.ts';
import type { Reads } from '../read-worker/types.ts';
import { readLinesPaced } from './chunks.ts';
import { CountsByFileSchema } from './counts.ts';
import type { Deriver, DerivedRow } from './deriver.ts';
import { DERIVERS } from './derivers.ts';
import { archiveKey, ordinal, readRejectedKeys } from './rejected.ts';

type VerifyFile = {
  readonly file: string;
  readonly expected: number;
  readonly found: number;
  readonly state: 'ok' | 'differs' | 'open' | 'no-source';
};

export type VerifyReport = {
  readonly exit: 0 | 1 | 2;
  readonly files: readonly VerifyFile[];
  readonly reason: string | null;
};

type VerifyOptions = {
  readonly dataDir: string;
  /** The state file and archive folder judged. Absent = `poe2` (S26 R8). */
  readonly game?: Game;
  /** `YYYY-MM-DD`, `null` = every file. */
  readonly from: string | null;
  readonly clocks: StoreClocks;
  readonly logger: StoreLogger;
  /** Defaults to the node adapter over `<dataDir>/archive/<game>`. */
  readonly archiveFs?: ArchiveFs;
  readonly yieldMacrotask: () => Promise<void>;
};

/** The parts verify runs on once the state file is open (the unit tests' seam). */
export type VerifyDeps = {
  readonly reads: Reads;
  readonly fs: ArchiveFs;
  readonly from: string | null;
  readonly clocks: StoreClocks;
  readonly yieldMacrotask: () => Promise<void>;
  /** Defaults to DERIVERS. */
  readonly derivers?: readonly Deriver<DerivedRow>[];
};

/** R26: one owner-run scan of a large table may pass the 10,000 ms default. */
const COUNT_DEADLINE_MS = 300_000;
const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/u;
const FILE_DAY = /\/(\d{4}-\d{2}-\d{2})\.jsonl$/u;
const DAY_LENGTH = 10;
const never = (): boolean => false;

class DidNotRun extends Error {}

const didNotRun = (reason: string): VerifyReport => ({ exit: 2, files: [], reason });

const utcDay = (ms: number): string => new Date(ms).toISOString().slice(0, DAY_LENGTH);

const atOrAfter = (day: string, from: string | null): boolean => from === null || day >= from;

/** The table's rows per archive_file, a refused read or an unparsable value throwing DidNotRun. */
const countsOf = async (reads: Reads, table: string): Promise<ReadonlyMap<string, number>> => {
  const answer = await reads.run(
    'rebuild.countsByFile',
    { table },
    { deadlineMs: COUNT_DEADLINE_MS },
  );
  if (!answer.ok) {
    throw new DidNotRun(`${table}: ${answer.error.code} ${answer.error.detail}`);
  }
  const parsed = CountsByFileSchema.safeParse(answer.value);
  if (!parsed.success) {
    throw new DidNotRun(`${table}: rebuild.countsByFile answer refused: ${parsed.error.message}`);
  }
  return new Map(parsed.data.map((count) => [count.file, count.rows]));
};

type FileRun = {
  readonly deps: VerifyDeps;
  readonly deriver: Deriver<DerivedRow>;
  readonly rejected: ReadonlySet<string>;
  readonly file: string;
};

/** The rows the file's lines derive, a refused line's rows not counted (AC35). */
const expectedOf = async (run: FileRun): Promise<number> => {
  const counter = { rows: 0 };
  const answer = await readLinesPaced({
    fs: run.deps.fs,
    file: run.file,
    clocks: run.deps.clocks,
    yieldMacrotask: run.deps.yieldMacrotask,
    stopped: never,
    onLines: (lines) => {
      for (const line of lines) {
        const record = parseJson(line.text, z.unknown(), 'ArchiveLine');
        if (record.ok && !run.rejected.has(archiveKey(line.ref.file, line.ref.offset))) {
          counter.rows += run.deriver.derive(record.value, line.ref).length;
        }
      }
    },
  });
  if (typeof answer !== 'string' && !answer.ok) {
    throw new DidNotRun(`${answer.error.code} ${answer.error.detail}`);
  }
  return counter.rows;
};

type Judged = {
  readonly day: string;
  readonly openFrom: string;
  readonly expected: number;
  readonly found: number;
};

/** The open day file is never judged: its newest lines may not have their rows committed yet. */
const stateOf = (j: Judged): VerifyFile['state'] => {
  if (j.day >= j.openFrom) {
    return 'open';
  }
  return j.expected === j.found ? 'ok' : 'differs';
};

type StreamFiles = { readonly judged: readonly VerifyFile[]; readonly listed: readonly string[] };

/** R10's closed rule: a day file is closed when its name is older than max(today UTC, the newest name). */
const verifyStream = async (
  run: Omit<FileRun, 'file'>,
  stream: string,
  counts: ReadonlyMap<string, number>,
): Promise<StreamFiles> => {
  const days = (await run.deps.fs.list(stream))
    .map((name) => DAY_FILE.exec(name)?.[1])
    .filter((day) => day !== undefined)
    .toSorted(ordinal);
  const today = utcDay(run.deps.clocks.nowMs());
  const newest = days.at(-1) ?? today;
  const openFrom = newest > today ? newest : today;
  const judged: VerifyFile[] = [];
  for (const day of days.filter((d) => atOrAfter(d, run.deps.from))) {
    const file = `${stream}/${day}.jsonl`;
    const expected = await expectedOf({ ...run, file });
    const found = counts.get(file) ?? 0;
    judged.push({ file, expected, found, state: stateOf({ day, openFrom, expected, found }) });
  }
  return { judged, listed: days.map((day) => `${stream}/${day}.jsonl`) };
};

/** Rows whose archive_file has no day file, judged only at or after `from` (a name with no day is judged). */
const noSource = (
  counts: ReadonlyMap<string, number>,
  listed: ReadonlySet<string>,
  from: string | null,
): VerifyFile[] =>
  [...counts]
    .filter(([file]) => {
      const day = FILE_DAY.exec(file)?.[1];
      return !listed.has(file) && (day === undefined || atOrAfter(day, from));
    })
    .map(([file, rows]) => ({ file, expected: 0, found: rows, state: 'no-source' }));

const verifyDeriver = async (
  deps: VerifyDeps,
  deriver: Deriver<DerivedRow>,
): Promise<readonly VerifyFile[]> => {
  const rejected = await readRejectedKeys({
    fs: deps.fs,
    from: deps.from,
    table: deriver.table,
    clocks: deps.clocks,
    yieldMacrotask: deps.yieldMacrotask,
    stopped: never,
  });
  const counts = await countsOf(deps.reads, deriver.table);
  const files: VerifyFile[] = [];
  const listed = new Set<string>();
  for (const stream of deriver.streams) {
    const result = await verifyStream({ deps, deriver, rejected }, stream, counts);
    files.push(...result.judged);
    for (const file of result.listed) {
      listed.add(file);
    }
  }
  return [...files, ...noSource(counts, listed, deps.from)];
};

const reasonOf = (error: unknown): string => {
  if (error instanceof DidNotRun) {
    return error.message;
  }
  const code =
    error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : '';
  const message = error instanceof Error ? error.message : String(error);
  return `archive unreadable: ${code} ${message}`.replace(/\s+/gu, ' ');
};

/** Exit 0 no file differs, 1 a closed file differs or has no source, 2 did not run. */
export const verifyReads = async (deps: VerifyDeps): Promise<VerifyReport> => {
  const files: VerifyFile[] = [];
  try {
    for (const deriver of deps.derivers ?? DERIVERS) {
      files.push(...(await verifyDeriver(deps, deriver)));
    }
  } catch (error) {
    return didNotRun(reasonOf(error));
  }
  const failed = files.some((file) => file.state === 'differs' || file.state === 'no-source');
  return { exit: failed ? 1 : 0, files, reason: null };
};

/** R26: opens the state file read-only (no lock, no write) beside a running daemon. */
export const verifyFromArchive = async (opts: VerifyOptions): Promise<VerifyReport> => {
  const { game = 'poe2' } = opts;
  const opened = openReadOnly({
    dataDir: opts.dataDir,
    game,
    clocks: opts.clocks,
    logger: opts.logger,
  });
  if (!opened.ok) {
    return didNotRun(`${opened.error.code} ${opened.error.detail}`);
  }
  try {
    return await verifyReads({
      reads: opened.value.reads,
      fs: opts.archiveFs ?? createNodeArchiveFs(join(opts.dataDir, 'archive', game)),
      from: opts.from,
      clocks: opts.clocks,
      yieldMacrotask: opts.yieldMacrotask,
    });
  } finally {
    opened.value.close();
  }
};
