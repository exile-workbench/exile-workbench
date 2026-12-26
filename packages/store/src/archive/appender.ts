// Archive appender (S5 R8, R9, R10, R12, R20): one LF-terminated line per call, one write at a time per stream in call order, 5000 ms bound from the call.
import type { Result } from '@exile-workbench/contracts';
import type { StoreClocks, StoreLogger } from '../deps.ts';
import { DayFileCursor } from './day-file.ts';
import type { ArchiveFs } from './port.ts';
import type { ArchiveFailure, ArchiveRef } from './types.ts';

// S5 R12: a line over 256 MiB is a bug upstream (S3 bounds a body at 32 MiB).
const MAX_LINE_BYTES = 268_435_456;
// S5 timers table: the append bound runs from the call, the wait for the file included.
const APPEND_BOUND_MS = 5000;
const LF = 0x0a;

export type AppendResult = Result<ArchiveRef, ArchiveFailure>;

export type AppenderDeps = {
  readonly fs: ArchiveFs;
  readonly clocks: StoreClocks;
  readonly logger: StoreLogger;
  /** The writer's view of a finished write (R20): false on io, full or timeout, true on success. */
  // eslint-disable-next-line no-restricted-syntax -- the S5 plan's Task 8 seam names onResult(ok: boolean, detail), the writer (Task 10) binds to it
  readonly onResult: (ok: boolean, detail: string) => void;
};

export type Appender = {
  /** Appends `line` (one JSON text, no LF) to `stream`'s day file. `signal` only withdraws a waiting append. */
  readonly append: (stream: string, line: string, signal: AbortSignal) => Promise<AppendResult>;
  /** R19's stop: every queued and later append resolves `corrupt`. */
  readonly halt: (detail: string) => void;
  /** Waits for the running writes, then queued and later appends resolve `closed` and handles close. */
  readonly close: () => Promise<void>;
  readonly counters: () => { readonly tornTails: number };
};

const refuse = (cause: ArchiveFailure['cause'], detail: string): AppendResult => ({
  ok: false,
  error: { kind: 'archive', cause, detail },
});

const CLOSED = (): AppendResult => refuse('closed', 'the archive is closed');

const errorCode = (error: unknown): string =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : '';

const describeError = (error: unknown): string => {
  const message = error instanceof Error ? error.message : String(error);
  const code = errorCode(error);
  return code === '' || message.startsWith(code) ? message : `${code} ${message}`;
};

/** UTF-8 bytes of `line` plus LF, or the refusal it gets before anything is queued (R12). */
const encodeLine = (line: string): Result<Uint8Array, AppendResult> => {
  if (line.includes('\n')) {
    return { ok: false, error: refuse('corrupt', 'an archive line holds an LF') };
  }
  // A string longer than the bound in UTF-16 units is over it in bytes too: no 256 MiB encode.
  const tooLarge = refuse('too-large', `an archive line over ${String(MAX_LINE_BYTES)} bytes`);
  if (line.length > MAX_LINE_BYTES) {
    return { ok: false, error: tooLarge };
  }
  const text = new TextEncoder().encode(line);
  if (text.length > MAX_LINE_BYTES) {
    return { ok: false, error: tooLarge };
  }
  const bytes = new Uint8Array(text.length + 1);
  bytes.set(text, 0);
  bytes[text.length] = LF;
  return { ok: true, value: bytes };
};

/** What every stream writer shares: the deps and the appender's closed flag. */
type StreamContext = AppenderDeps & {
  readonly onTornTail: () => void;
  readonly isClosed: () => boolean;
};

/** One append call: waiting for its turn, writing, or settled. */
class PendingAppend {
  public readonly bytes: Uint8Array;
  public state: 'waiting' | 'writing' | 'done' = 'waiting';
  public timedOut = false;
  private readonly resolve: (result: AppendResult) => void;
  private readonly detach: (() => void)[] = [];

  public constructor(bytes: Uint8Array, resolve: (result: AppendResult) => void) {
    this.bytes = bytes;
    this.resolve = resolve;
  }

  public onRelease(fn: () => void): void {
    this.detach.push(fn);
  }

  /** Resolves the call once. The timer and the abort listener are dropped. */
  public settle(result: AppendResult): void {
    if (this.state === 'done') {
      return;
    }
    this.state = 'done';
    this.release();
    this.resolve(result);
  }

  /** The bound passed while the write runs: the call resolves now, the write still finishes. */
  public expire(result: AppendResult): void {
    this.timedOut = true;
    this.settle(result);
  }

  public release(): void {
    for (const fn of this.detach.splice(0)) {
      fn();
    }
  }
}

/** R8 for one stream: a FIFO whose next write starts only after the previous one settled and R10 ran. */
class StreamWriter {
  public running: Promise<void> | null = null;
  private readonly ctx: StreamContext;
  private readonly stream: string;
  private readonly cursor: DayFileCursor;
  private readonly queue: PendingAppend[] = [];

  public constructor(ctx: StreamContext, stream: string) {
    this.ctx = ctx;
    this.stream = stream;
    this.cursor = new DayFileCursor({
      fs: ctx.fs,
      logger: ctx.logger,
      stream,
      onTornTail: ctx.onTornTail,
    });
  }

  public async enqueue(bytes: Uint8Array, signal: AbortSignal): Promise<AppendResult> {
    return new Promise<AppendResult>((resolve) => {
      const entry = new PendingAppend(bytes, resolve);
      const onAbort = (): void => {
        if (entry.state === 'waiting') {
          this.withdraw(
            entry,
            refuse('aborted', `${this.stream}: aborted before its write started`),
          );
        }
      };
      signal.addEventListener('abort', onAbort, { once: true });
      entry.onRelease(() => {
        signal.removeEventListener('abort', onAbort);
      });
      entry.onRelease(
        this.ctx.clocks.setTimeout(() => {
          this.timeOut(entry);
        }, APPEND_BOUND_MS),
      );
      this.queue.push(entry);
      this.pump();
    });
  }

  /** Settles every waiting append with `result`. */
  public drop(result: AppendResult): void {
    for (const entry of this.queue.splice(0)) {
      entry.settle(result);
    }
  }

  public async release(): Promise<void> {
    await this.cursor.release();
  }

  private withdraw(entry: PendingAppend, result: AppendResult): void {
    const at = this.queue.indexOf(entry);
    if (at !== -1) {
      this.queue.splice(at, 1);
    }
    entry.settle(result);
  }

  private timeOut(entry: PendingAppend): void {
    const detail = `${this.stream}: append not finished ${String(APPEND_BOUND_MS)} ms after the call`;
    if (entry.state === 'waiting') {
      this.withdraw(entry, refuse('timeout', detail));
    } else if (entry.state === 'writing') {
      entry.expire(refuse('timeout', detail));
    } else {
      return;
    }
    this.ctx.logger.warn({ stream: this.stream }, 'archive append timed out');
    this.ctx.onResult(false, detail);
  }

  private pump(): void {
    if (this.running !== null) {
      return;
    }
    const entry = this.queue.shift();
    if (entry === undefined) {
      return;
    }
    if (this.ctx.isClosed()) {
      entry.settle(CLOSED());
      this.pump();
      return;
    }
    entry.state = 'writing';
    this.running = this.write(entry).finally(() => {
      entry.release();
      this.running = null;
      this.pump();
    });
  }

  private async write(entry: PendingAppend): Promise<void> {
    let file: string | null = null;
    try {
      const at = await this.cursor.next(this.ctx.clocks.nowMs());
      file = at.file;
      await this.ctx.fs.append(at.file, entry.bytes);
      await this.ctx.fs.fsync(at.file);
      this.cursor.advance(entry.bytes.length);
      if (entry.timedOut) {
        // R8: a write that returned after its bound still gets R10 before the next one.
        await this.cursor.recheck(at.file);
        return;
      }
      entry.settle({
        ok: true,
        value: { file: at.file, offset: at.offset, length: entry.bytes.length - 1 },
      });
      this.ctx.onResult(true, `${at.file}@${String(at.offset)}`);
    } catch (error) {
      await this.fail(entry, file, error);
    }
  }

  /** R10 after a failed write, then `full` for ENOSPC and `io` otherwise. The line is never written again. */
  private async fail(entry: PendingAppend, file: string | null, error: unknown): Promise<void> {
    const detail = `${file ?? this.stream}: ${describeError(error)}`;
    if (file !== null) {
      try {
        await this.cursor.recheck(file);
      } catch (checkError) {
        this.ctx.logger.warn(
          { file, error: describeError(checkError) },
          'archive tail check failed',
        );
      }
    }
    this.ctx.logger.warn({ stream: this.stream, detail }, 'archive append failed');
    if (entry.state !== 'done') {
      entry.settle(refuse(errorCode(error) === 'ENOSPC' ? 'full' : 'io', detail));
      this.ctx.onResult(false, detail);
    }
  }
}

export const createAppender = (deps: AppenderDeps): Appender => {
  const writers = new Map<string, StreamWriter>();
  let tornTails = 0;
  let halted: string | null = null;
  let closed = false;
  const ctx: StreamContext = {
    ...deps,
    onTornTail: () => {
      tornTails += 1;
    },
    isClosed: () => closed,
  };
  const writerOf = (stream: string): StreamWriter => {
    const writer = writers.get(stream) ?? new StreamWriter(ctx, stream);
    writers.set(stream, writer);
    return writer;
  };

  return {
    append: async (stream, line, signal) => {
      const encoded = encodeLine(line);
      if (!encoded.ok) {
        return encoded.error;
      }
      if (halted !== null) {
        return refuse('corrupt', halted);
      }
      if (closed) {
        return CLOSED();
      }
      if (signal.aborted) {
        return refuse('aborted', `${stream}: aborted before the call`);
      }
      return writerOf(stream).enqueue(encoded.value, signal);
    },
    halt: (detail) => {
      halted = detail;
      for (const writer of writers.values()) {
        writer.drop(refuse('corrupt', detail));
      }
    },
    close: async () => {
      closed = true;
      await Promise.all([...writers.values()].map(async (writer) => writer.running));
      for (const writer of writers.values()) {
        writer.drop(CLOSED());
        await writer.release();
      }
    },
    counters: () => ({ tornTails }),
  };
};
