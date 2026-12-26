// Archive reader (S5 R10): resolves a pointer to its JSON text and scans a day file, skipping fragments and unknown `v`, counting them, never throwing.
import { z } from 'zod';
import { parseJson, type Result } from '@exile-workbench/contracts';
import type { StoreLogger } from '../deps.ts';
import type { ArchiveFs } from './port.ts';
import type { ArchiveReadError, ArchiveRef } from './types.ts';

const LF = 0x0a;

/** A readable line: one JSON object with `v: 1`. Other members are the stream's content. */
const ArchiveLineSchema = z.looseObject({ v: z.literal(1) });

type ArchiveLine = {
  readonly ref: ArchiveRef;
  readonly text: string;
};

export type ArchiveReaderDeps = {
  readonly fs: ArchiveFs;
  readonly logger: StoreLogger;
};

export type ArchiveReader = {
  /** The JSON text of the line `ref` points at. */
  readonly read: (ref: ArchiveRef) => Promise<Result<string, ArchiveReadError>>;
  /** Every readable line of `file` in order. Fragments and unknown `v` are skipped and counted. */
  readonly scan: (file: string) => Promise<Result<readonly ArchiveLine[], ArchiveReadError>>;
  /** Lines skipped by `scan` plus `read` answers of archive.unreadable since the reader was made (R10, StoreHealth.unreadableLines). */
  readonly unreadableLines: () => number;
};

type Refusal = { readonly ok: false; readonly error: ArchiveReadError };

const fail = (code: ArchiveReadError['code'], detail: string): Refusal => ({
  ok: false,
  error: { code, detail },
});

const errorCode = (error: unknown): string =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : '';

const ioFailure = (file: string, error: unknown): Refusal => {
  const code = errorCode(error);
  if (code === 'ENOENT') {
    return fail('archive.missing', `${file}: no such archive file`);
  }
  const message = error instanceof Error ? error.message : String(error);
  return fail('store.read', `${file}: ${code} ${message}`);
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

/** The UTF-8 text of `bytes` when it is one readable line, else null. */
const readableText = (bytes: Uint8Array): string | null => {
  const text = decodeUtf8(bytes);
  return text.ok && parseJson(text.value, ArchiveLineSchema, 'ArchiveLine').ok ? text.value : null;
};

const isLinePointer = (ref: ArchiveRef): boolean =>
  Number.isSafeInteger(ref.offset) &&
  Number.isSafeInteger(ref.length) &&
  ref.offset >= 0 &&
  ref.length > 0;

const readLine = async (
  deps: ArchiveReaderDeps,
  ref: ArchiveRef,
): Promise<Result<string, ArchiveReadError>> => {
  const unreadable = (): Refusal => {
    deps.logger.warn(
      { file: ref.file, offset: ref.offset, length: ref.length },
      'archive line unreadable',
    );
    return fail(
      'archive.unreadable',
      `${ref.file}@${String(ref.offset)}: not one complete v:1 line`,
    );
  };
  if (!isLinePointer(ref)) {
    return unreadable();
  }
  // One byte either side proves the range is a whole line: start of file or LF before, LF after.
  const lead = ref.offset === 0 ? 0 : 1;
  const want = lead + ref.length + 1;
  let bytes: Uint8Array;
  try {
    bytes = await deps.fs.readRange(ref.file, ref.offset - lead, want);
  } catch (error) {
    return ioFailure(ref.file, error);
  }
  const body = bytes.subarray(lead, lead + ref.length);
  const whole =
    bytes.length === want &&
    (lead === 0 || bytes[0] === LF) &&
    bytes[want - 1] === LF &&
    !body.includes(LF);
  const text = whole ? readableText(body) : null;
  return text === null ? unreadable() : { ok: true, value: text };
};

type ScanResult = { readonly lines: readonly ArchiveLine[]; readonly skippedAt: readonly number[] };

const splitLines = (file: string, bytes: Uint8Array): ScanResult => {
  const lines: ArchiveLine[] = [];
  const skippedAt: number[] = [];
  for (let offset = 0; offset < bytes.length;) {
    const lf = bytes.indexOf(LF, offset);
    // A tail with no LF is a torn write: a fragment even when it happens to parse.
    const end = lf === -1 ? bytes.length : lf;
    const text = lf === -1 ? null : readableText(bytes.subarray(offset, end));
    if (text === null) {
      skippedAt.push(offset);
    } else {
      lines.push({ ref: { file, offset, length: end - offset }, text });
    }
    offset = end + 1;
  }
  return { lines, skippedAt };
};

const scanFile = async (
  deps: ArchiveReaderDeps,
  file: string,
): Promise<Result<ScanResult, ArchiveReadError>> => {
  let bytes: Uint8Array;
  try {
    const { size } = await deps.fs.stat(file);
    bytes = await deps.fs.readRange(file, 0, size);
  } catch (error) {
    return ioFailure(file, error);
  }
  const scanned = splitLines(file, bytes);
  if (scanned.skippedAt.length > 0) {
    deps.logger.warn(
      { file, skipped: scanned.skippedAt.length, firstOffset: scanned.skippedAt[0] },
      'archive lines unreadable, skipped',
    );
  }
  return { ok: true, value: scanned };
};

export const createReader = (deps: ArchiveReaderDeps): ArchiveReader => {
  let unreadable = 0;
  return {
    read: async (ref) => {
      const answer = await readLine(deps, ref);
      if (!answer.ok && answer.error.code === 'archive.unreadable') {
        unreadable += 1;
      }
      return answer;
    },
    scan: async (file) => {
      const scanned = await scanFile(deps, file);
      if (!scanned.ok) {
        return scanned;
      }
      unreadable += scanned.value.skippedAt.length;
      return { ok: true, value: scanned.value.lines };
    },
    unreadableLines: () => unreadable,
  };
};
