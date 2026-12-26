// MemoryArchive (S5 R26): the archive port over in-memory bytes, with injected faults (torn tail, partial write, ENOSPC, fsync delay, free bytes) and call counters.
import type { ArchiveFs, ArchiveStat } from '../src/archive/port.ts';
import type { FakeMonoClock } from './fake-clocks.ts';

const DEFAULT_FREE_BYTES = 1_099_511_627_776;
const TORN_FRAGMENT = '{"v":1,"id":"torn-tail","bo';

export type MemoryArchiveCounts = {
  readonly reads: number;
  readonly appends: number;
  readonly fsyncs: number;
  readonly stats: number;
};

export type MemoryArchiveInject = {
  /** `file` ends with a fragment and no LF, as a write cut by a crash leaves it. */
  readonly tornTail: (file: string) => void;
  /** The next append writes only its first `bytes` bytes, then rejects with an Error carrying `code`. */
  readonly partialWrite: (bytes: number, code: string) => void;
  /** The next `times` appends reject `ENOSPC` and write nothing. */
  readonly enospc: (times: number) => void;
  /** Every fsync resolves after `ms` of fake monotonic time, `Infinity` = never, 0 = at once. */
  readonly fsyncDelay: (ms: number) => void;
  readonly freeBytes: (n: number) => void;
};

const fsError = (code: string, detail: string): Error =>
  Object.assign(new Error(`${code}: ${detail}`), { code });

const concat = (head: Uint8Array, tail: Uint8Array): Uint8Array => {
  const joined = new Uint8Array(head.length + tail.length);
  joined.set(head, 0);
  joined.set(tail, head.length);
  return joined;
};

const EMPTY = (): Uint8Array => new Uint8Array(0);

/** Runs `fn` now and hands its value or its throw back as a promise, as the node adapter's calls answer. */
const settle = async <T>(fn: () => T): Promise<T> => Promise.resolve(fn());

/** File names are ASCII stream days: ordinal order, never the machine locale's. */
const ordinal = (a: string, b: string): number => {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
};

export class MemoryArchive implements ArchiveFs {
  public readonly inject: MemoryArchiveInject;
  private readonly mono: FakeMonoClock;
  private readonly files = new Map<string, Uint8Array>();
  private enospcLeft = 0;
  private partial: { readonly bytes: number; readonly code: string } | null = null;
  private fsyncDelayMs = 0;
  private free = DEFAULT_FREE_BYTES;
  private reads = 0;
  private appends = 0;
  private fsyncs = 0;
  private stats = 0;

  public constructor(mono: FakeMonoClock) {
    this.mono = mono;
    this.inject = {
      tornTail: (file) => {
        const fragment = new TextEncoder().encode(TORN_FRAGMENT);
        this.files.set(file, concat(this.files.get(file) ?? EMPTY(), fragment));
      },
      partialWrite: (bytes, code) => {
        this.partial = { bytes, code };
      },
      enospc: (times) => {
        this.enospcLeft = times;
      },
      fsyncDelay: (ms) => {
        this.fsyncDelayMs = ms;
      },
      freeBytes: (n) => {
        this.free = n;
      },
    };
  }

  public readonly stat = async (file: string): Promise<ArchiveStat> =>
    settle(() => {
      this.stats += 1;
      const bytes = this.existing(file);
      return { size: bytes.length, lastByte: bytes.at(-1) ?? null };
    });

  public readonly append = async (file: string, bytes: Uint8Array): Promise<void> =>
    settle(() => {
      this.appendNow(file, bytes);
    });

  public readonly fsync = async (file: string): Promise<void> => {
    this.fsyncs += 1;
    this.existing(file);
    const delay = this.fsyncDelayMs;
    if (delay <= 0) {
      return;
    }
    await new Promise<void>((resolve) => {
      // Infinity = an fsync whose system call never returns: no timer, never settles.
      if (delay !== Number.POSITIVE_INFINITY) {
        this.mono.setTimeout(resolve, delay);
      }
    });
  };

  public readonly list = async (dir: string): Promise<readonly string[]> =>
    settle(() => {
      const prefix = `${dir}/`;
      return [...this.files.keys()]
        .filter((file) => file.startsWith(prefix) && !file.slice(prefix.length).includes('/'))
        .map((file) => file.slice(prefix.length))
        .sort(ordinal);
    });

  public readonly readRange = async (
    file: string,
    offset: number,
    length: number,
  ): Promise<Uint8Array> =>
    settle(() => {
      this.reads += 1;
      return this.existing(file).slice(offset, offset + length);
    });

  public readonly freeBytes = async (): Promise<number> => settle(() => this.free);

  public readonly close = async (): Promise<void> => {
    // Nothing to release: the memory archive holds no handles.
  };

  public counts(): MemoryArchiveCounts {
    return { reads: this.reads, appends: this.appends, fsyncs: this.fsyncs, stats: this.stats };
  }

  /** A copy of `file`'s bytes, `undefined` when it does not exist. */
  public bytesOf(file: string): Uint8Array | undefined {
    return this.files.get(file)?.slice();
  }

  /** Deletes `file`, as a hand deletion does (S5 edges: a pointer into it answers archive.missing). */
  public remove(file: string): void {
    this.files.delete(file);
  }

  private appendNow(file: string, bytes: Uint8Array): void {
    this.appends += 1;
    if (this.enospcLeft > 0) {
      this.enospcLeft -= 1;
      throw fsError('ENOSPC', file);
    }
    const current = this.files.get(file) ?? EMPTY();
    const cut = this.partial;
    if (cut !== null) {
      this.partial = null;
      this.files.set(file, concat(current, bytes.slice(0, cut.bytes)));
      throw fsError(cut.code, `${file} cut after ${String(cut.bytes)} bytes`);
    }
    this.files.set(file, concat(current, bytes));
  }

  private existing(file: string): Uint8Array {
    const bytes = this.files.get(file);
    if (bytes === undefined) {
      throw fsError('ENOENT', file);
    }
    return bytes;
  }
}
