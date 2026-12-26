// Paced line chunks (S9 R29, R26, R28): a day file read as whole lines in chunks of at most 1 MiB, one macrotask yield and a 100 ms monotonic pause after each.
import { z } from 'zod';
import { parseJson, type Result } from '@exile-workbench/contracts';
import type { ArchiveFs } from '../archive/port.ts';
import type { ArchiveReadError, ArchiveRef } from '../archive/types.ts';
import type { StoreClocks } from '../deps.ts';

const LF = 0x0a;
const CHUNK_BYTES = 1_048_576;
const PAUSE_MS = 100;

/** As `archive/reader.ts:10-11`: a readable line is one JSON object with `v: 1`. */
const ArchiveLineSchema = z.looseObject({ v: z.literal(1) });

/** One readable line: its pointer (`length` without the LF) and its JSON text. */
export type PacedLine = {
  readonly ref: ArchiveRef;
  readonly text: string;
};

type PacedReadOptions = {
  readonly fs: ArchiveFs;
  readonly file: string;
  readonly clocks: StoreClocks;
  readonly yieldMacrotask: () => Promise<void>;
  /** Checked before each chunk: true reads no further chunk. */
  readonly stopped: () => boolean;
  readonly onLines: (lines: readonly PacedLine[]) => void | Promise<void>;
};

type PacedAnswer = 'done' | 'stopped' | Result<never, ArchiveReadError>;

type Refusal = { readonly ok: false; readonly error: ArchiveReadError };

const ioFailure = (file: string, error: unknown): Refusal => {
  const code =
    error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : '';
  if (code === 'ENOENT') {
    return {
      ok: false,
      error: { code: 'archive.missing', detail: `${file}: no such archive file` },
    };
  }
  const message = error instanceof Error ? error.message : String(error);
  return { ok: false, error: { code: 'store.read', detail: `${file}: ${code} ${message}` } };
};

const notUtf8 = (error: unknown): Result<string, string> => ({
  ok: false,
  error: error instanceof Error ? error.message : String(error),
});

const decodeUtf8 = (bytes: Uint8Array): Result<string, string> => {
  try {
    return { ok: true, value: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
  } catch (error) {
    return notUtf8(error);
  }
};

/** The UTF-8 text of `bytes` when it is one readable line, else null (as `archive/reader.ts`). */
const readableText = (bytes: Uint8Array): string | null => {
  const text = decodeUtf8(bytes);
  return text.ok && parseJson(text.value, ArchiveLineSchema, 'ArchiveLine').ok ? text.value : null;
};

/** The readable lines of `bytes`, which holds whole lines only and starts at `start` in `file`. */
const parseLines = (file: string, start: number, bytes: Uint8Array): PacedLine[] => {
  const lines: PacedLine[] = [];
  for (let offset = 0; offset < bytes.length;) {
    const lf = bytes.indexOf(LF, offset);
    const text = readableText(bytes.subarray(offset, lf));
    if (text !== null) {
      lines.push({ ref: { file, offset: start + offset, length: lf - offset }, text });
    }
    offset = lf + 1;
  }
  return lines;
};

const join = (head: Uint8Array, tail: Uint8Array): Uint8Array => {
  const joined = new Uint8Array(head.length + tail.length);
  joined.set(head, 0);
  joined.set(tail, head.length);
  return joined;
};

type Chunk = { readonly whole: Uint8Array; readonly atEnd: boolean };

/** Reads from `start` in ranges of at most 1 MiB until one holds an LF or the file ends: the chunk is the bytes through the last LF. */
const readChunk = async (opts: PacedReadOptions, start: number): Promise<Chunk> => {
  let bytes: Uint8Array = new Uint8Array(0);
  for (;;) {
    const range = await opts.fs.readRange(opts.file, start + bytes.length, CHUNK_BYTES);
    const searchFrom = bytes.length;
    bytes = join(bytes, range);
    const atEnd = range.length < CHUNK_BYTES;
    const lastLf = bytes.lastIndexOf(LF);
    // A line longer than a chunk reads on until its LF. Bytes after the last LF at the end are a torn line, skipped.
    if (lastLf >= searchFrom || atEnd) {
      return { whole: bytes.subarray(0, lastLf + 1), atEnd };
    }
  }
};

const pause = async (clocks: StoreClocks): Promise<void> =>
  new Promise<void>((resolve) => {
    clocks.setTimeout(resolve, PAUSE_MS);
  });

/** Every readable line of `opts.file` in order, handed to `onLines` one chunk at a time (S9 R29). */
export const readLinesPaced = async (opts: PacedReadOptions): Promise<PacedAnswer> => {
  for (let start = 0; ;) {
    if (opts.stopped()) {
      return 'stopped';
    }
    let chunk: Chunk;
    try {
      chunk = await readChunk(opts, start);
    } catch (error) {
      return ioFailure(opts.file, error);
    }
    if (chunk.whole.length === 0 && chunk.atEnd) {
      return 'done';
    }
    const lines = parseLines(opts.file, start, chunk.whole);
    if (lines.length > 0) {
      await opts.onLines(lines);
    }
    start += chunk.whole.length;
    await opts.yieldMacrotask();
    await pause(opts.clocks);
    if (chunk.atEnd) {
      return 'done';
    }
  }
};
