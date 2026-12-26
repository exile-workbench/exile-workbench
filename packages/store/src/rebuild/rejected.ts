// The store-rejected key reader (S9 R26, R28, S5 R7): the archive keys of one table's refused ops, read from both the M1 and the M2 row shape.
import { z } from 'zod';
import { parseJson } from '@exile-workbench/contracts';
import type { ArchiveFs } from '../archive/port.ts';
import type { StoreClocks } from '../deps.ts';
import { readLinesPaced, type PacedLine } from './chunks.ts';

/** The stream the batch runner writes a refused op's line to (`writer/batch-runner.ts:10`). */
const REJECTED_STREAM = 'store-rejected';
const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/u;

const OpSchema = z.looseObject({ op: z.string() });

// M2 (`rebuild/deriver.ts`): the deriver's table and its row count beside the pointer.
const M2RowSchema = z.looseObject({
  table: z.string(),
  archive_file: z.string(),
  archive_offset: z.number().int().nonnegative(),
  rows: z.number().int().nonnegative(),
});

// M1 (`trade/ingest.ts` before S9): the listing count beside the pointer, no table.
const M1RowSchema = z.looseObject({
  archive_file: z.string(),
  archive_offset: z.number().int().nonnegative(),
  listings: z.number().int().nonnegative(),
});

const RejectedLineSchema = z.looseObject({ row: z.union([M2RowSchema, M1RowSchema]) });

type RejectedKeysOptions = {
  readonly fs: ArchiveFs;
  /** `YYYY-MM-DD`: store-rejected day files before it are skipped, `null` reads every file. */
  readonly from: string | null;
  readonly table: string;
  readonly clocks: StoreClocks;
  readonly yieldMacrotask: () => Promise<void>;
  /** Checked before each chunk: true answers the keys read so far. */
  readonly stopped: () => boolean;
};

/** Day file names are ASCII: ordinal order, never the machine locale's. */
export const ordinal = (a: string, b: string): number => {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
};

/** The key of one archive line: `<archive_file>#<archive_offset>`. */
export const archiveKey = (file: string, offset: number): string => `${file}#${String(offset)}`;

/** The key of a refused op of `table` on this line, or null for any other line. */
const keyOf = (line: PacedLine, table: string): string | null => {
  const op = parseJson(line.text, OpSchema, 'StoreRejectedLine');
  if (!op.ok || op.value.op !== table) {
    return null;
  }
  const parsed = parseJson(line.text, RejectedLineSchema, 'StoreRejectedLine');
  if (!parsed.ok) {
    return null;
  }
  const { row } = parsed.value;
  if ('table' in row && row.table !== table) {
    return null;
  }
  return archiveKey(row.archive_file, row.archive_offset);
};

/** The store-rejected day files at or after `from`, oldest first. A refused op's line is written on or after its archive line's day. */
const rejectedFiles = async (fs: ArchiveFs, from: string | null): Promise<readonly string[]> => {
  const names = await fs.list(REJECTED_STREAM);
  return names
    .filter((name) => {
      const day = DAY_FILE.exec(name)?.[1];
      return day !== undefined && (from === null || day >= from);
    })
    .toSorted(ordinal)
    .map((name) => `${REJECTED_STREAM}/${name}`);
};

/** Every key of `table`'s store-rejected lines (S9 R28). An unreadable file rejects with an Error whose `code` is the read's. */
export const readRejectedKeys = async (opts: RejectedKeysOptions): Promise<ReadonlySet<string>> => {
  const keys = new Set<string>();
  for (const file of await rejectedFiles(opts.fs, opts.from)) {
    const answer = await readLinesPaced({
      fs: opts.fs,
      file,
      clocks: opts.clocks,
      yieldMacrotask: opts.yieldMacrotask,
      stopped: opts.stopped,
      onLines: (lines) => {
        for (const line of lines) {
          const key = keyOf(line, opts.table);
          if (key !== null) {
            keys.add(key);
          }
        }
      },
    });
    if (answer === 'stopped') {
      return keys;
    }
    if (typeof answer !== 'string' && !answer.ok) {
      throw Object.assign(new Error(`store-rejected: ${answer.error.detail}`), {
        code: answer.error.code,
      });
    }
  }
  return keys;
};
