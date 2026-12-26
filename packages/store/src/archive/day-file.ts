// Archive day file (S5 R9, R10): a stream's file is the UTC day, never older than the newest file in its folder or the last day written, opened with the torn-tail check.
import type { StoreLogger } from '../deps.ts';
import type { ArchiveFs } from './port.ts';
import { repairTail } from './torn-tail.ts';

const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;
const DAY_LENGTH = 10;

/** The day of a `<YYYY-MM-DD>.jsonl` name, null for any other name (`.parquet`, `.tmp`). */
export const dayOf = (name: string): string | null => DAY_FILE.exec(name)?.[1] ?? null;

/** `YYYY-MM-DD` of `ms` in UTC. */
const utcDay = (ms: number): string => new Date(ms).toISOString().slice(0, DAY_LENGTH);

/** The later of two `YYYY-MM-DD` days, `null` counting as none. ISO days order as strings. */
const laterDay = (a: string, b: string | null): string => (b !== null && b > a ? b : a);

/** The newest day among `names` that are `YYYY-MM-DD.jsonl`, `null` when none is. */
const newestDay = (names: readonly string[]): string | null => {
  let newest: string | null = null;
  for (const name of names) {
    if (DAY_FILE.test(name)) {
      newest = laterDay(name.slice(0, DAY_LENGTH), newest);
    }
  }
  return newest;
};

/** The archive path of `stream`'s file for `day`, relative to `archive/poe2/`. */
const dayFile = (stream: string, day: string): string => `${stream}/${day}.jsonl`;

export type DayFileDeps = {
  readonly fs: ArchiveFs;
  readonly logger: StoreLogger;
  readonly stream: string;
  /** Called once per LF that closed a torn tail (R10 `tornTails`). */
  readonly onTornTail: () => void;
};

/** Where the next line of one stream goes: its day file and the offset tracked since the last stat. */
export class DayFileCursor {
  private readonly deps: DayFileDeps;
  /** max(newest file name at first use, last day written), `null` before the first use. */
  private lastDay: string | null = null;
  private listed = false;
  /** The open day file and its next offset, `null` when it must be opened and checked again. */
  private open: { readonly file: string; size: number } | null = null;

  public constructor(deps: DayFileDeps) {
    this.deps = deps;
  }

  /** R9's file for a write at wall time `nowMs` and its offset. A new file is closed over the old one and checked (R10). */
  public async next(nowMs: number): Promise<{ readonly file: string; readonly offset: number }> {
    if (!this.listed) {
      const names = await this.deps.fs.list(this.deps.stream);
      this.lastDay = laterDay(newestDay(names) ?? '', this.lastDay);
      this.listed = true;
    }
    const day = laterDay(utcDay(nowMs), this.lastDay);
    this.lastDay = day;
    const file = dayFile(this.deps.stream, day);
    if (this.open?.file !== file) {
      await this.release();
      await this.recheck(file);
    }
    return { file, offset: this.open?.size ?? 0 };
  }

  /** A complete line of `bytes` (LF included) landed at the tracked offset. */
  public advance(bytes: number): void {
    if (this.open !== null) {
      this.open.size += bytes;
    }
  }

  /** R10: stat `file`, one LF when torn, the next offset from stat. A rejection leaves it to check again. */
  public async recheck(file: string): Promise<void> {
    this.open = null;
    const fixed = await repairTail(this.deps.fs, this.deps.logger, file);
    if (fixed.repaired) {
      this.deps.onTornTail();
    }
    this.open = { file, size: fixed.size };
  }

  /** Releases the open day file's handle: at rollover after its last fsync, and at close. */
  public async release(): Promise<void> {
    const file = this.open?.file;
    this.open = null;
    if (file !== undefined) {
      await this.deps.fs.close(file);
    }
  }
}
