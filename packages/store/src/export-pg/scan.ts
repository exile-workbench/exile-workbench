// The stream scan (S11 R7a, R18): every readable line of every day file of one stream, with its ref, file then offset, the unreadable lines counted.
import type { Result } from '@exile-workbench/contracts';
import type { ArchiveFs } from '../archive/port.ts';
import type { ArchiveReadError, ArchiveRef } from '../archive/types.ts';
import type { StoreClocks } from '../deps.ts';
import { readLinesPaced, type PacedLine } from '../rebuild/chunks.ts';
import { ordinal } from '../rebuild/rejected.ts';

const DAY_FILE = /^\d{4}-\d{2}-\d{2}\.jsonl$/u;
const LF = 0x0a;

export type ScanOptions = {
  readonly fs: ArchiveFs;
  readonly stream: string;
  readonly clocks: StoreClocks;
  readonly yieldMacrotask: () => Promise<void>;
  readonly onLine: (line: { readonly text: string; readonly ref: ArchiveRef }) => void;
};

export type ScanCount = { readonly lines: number; readonly unreadable: number };

type Gap = { readonly from: number; readonly to: number };

const listFailure = (stream: string, error: unknown): Result<never, ArchiveReadError> => ({
  ok: false,
  error: {
    code: 'store.read',
    detail: `${stream}: ${error instanceof Error ? error.message : String(error)}`,
  },
});

/** The stream's day files in name order. Both list adapters answer [] for a missing folder. */
const dayFiles = async (
  fs: ArchiveFs,
  stream: string,
): Promise<Result<readonly string[], ArchiveReadError>> => {
  try {
    const names = await fs.list(stream);
    return { ok: true, value: names.filter((name) => DAY_FILE.test(name)).toSorted(ordinal) };
  } catch (error) {
    return listFailure(stream, error);
  }
};

/** Lines the paced reader skipped in `gap`: each LF ends one, a tail with no LF is one more. */
const skippedIn = async (fs: ArchiveFs, file: string, gap: Gap): Promise<number> => {
  if (gap.to <= gap.from) {
    return 0;
  }
  const bytes = await fs.readRange(file, gap.from, gap.to - gap.from);
  const ends = bytes.reduce((n, byte) => n + Number(byte === LF), 0);
  return ends + Number(bytes.at(-1) !== LF);
};

const scanFile = async (
  opts: ScanOptions,
  file: string,
): Promise<Result<ScanCount, ArchiveReadError>> => {
  const gaps: Gap[] = [];
  const seen = { lines: 0, next: 0 };
  const answer = await readLinesPaced({
    fs: opts.fs,
    file,
    clocks: opts.clocks,
    yieldMacrotask: opts.yieldMacrotask,
    stopped: () => false,
    onLines: (lines: readonly PacedLine[]) => {
      for (const line of lines) {
        if (line.ref.offset > seen.next) {
          gaps.push({ from: seen.next, to: line.ref.offset });
        }
        seen.next = line.ref.offset + line.ref.length + 1;
        seen.lines += 1;
        opts.onLine({ text: line.text, ref: line.ref });
      }
    },
  });
  if (typeof answer !== 'string') {
    return answer;
  }
  gaps.push({ from: seen.next, to: (await opts.fs.stat(file)).size });
  let unreadable = 0;
  for (const gap of gaps) {
    unreadable += await skippedIn(opts.fs, file, gap);
  }
  return { ok: true, value: { lines: seen.lines, unreadable } };
};

/** R18: every line of every day file, file then offset order. An absent stream hands none. */
export const scanStream = async (
  opts: ScanOptions,
): Promise<Result<ScanCount, ArchiveReadError>> => {
  const files = await dayFiles(opts.fs, opts.stream);
  if (!files.ok) {
    return files;
  }
  const total = { lines: 0, unreadable: 0 };
  for (const name of files.value) {
    const scanned = await scanFile(opts, `${opts.stream}/${name}`);
    if (!scanned.ok) {
      return scanned;
    }
    total.lines += scanned.value.lines;
    total.unreadable += scanned.value.unreadable;
  }
  return { ok: true, value: total };
};
