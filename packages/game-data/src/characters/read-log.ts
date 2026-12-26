// The reader of the game's client log (S48 R37): once whole, then only what was added, over a file the game holds open, cuts or replaces. What it answers is all the store needs to go on after a restart.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { factsOf, type LogFact } from './log-lines.ts';
import { foldFacts, SeenCharacterSchema, type SeenCharacter } from './seen.ts';

/** The two disk calls it needs, met by the daemon's fs adapter. Both throw on an absent or busy file. */
export type LogFiles = {
  readonly fileSize: (path: string) => Promise<number>;
  readonly readRange: (path: string, start: number, length: number) => Promise<Uint8Array>;
};

export type LogState = {
  /** The first byte not read yet: the start of a line. */
  readonly offset: number;
  /** The file's first bytes by their hash: another file under the same path has others. Null = nothing read yet. */
  readonly head: { readonly length: number; readonly sha256: string } | null;
  /** The latest time of a line that counted, null with none: not the last line's, the clock can be set back. */
  readonly latestAtMs: number | null;
  /** Set while a cut or new file is read again: no line counts up to the first one that is later than this. */
  readonly cutAtMs: number | null;
  readonly seen: readonly SeenCharacter[];
};

export const LogStateSchema: z.ZodType<LogState> = z.object({
  offset: z.int().min(0),
  head: z.object({ length: z.int().min(1), sha256: z.string().length(64) }).nullable(),
  latestAtMs: z.int().min(0).nullable(),
  cutAtMs: z.int().min(0).nullable(),
  seen: z.array(SeenCharacterSchema),
});

export const NOTHING_READ: LogState = {
  ...{ offset: 0, head: null },
  ...{ latestAtMs: null, cutAtMs: null, seen: [] },
} as const;

const HEAD_BYTES = 256;
const CHUNK_BYTES = 1_048_576;
const LINE_END = 10;

type Asked = {
  readonly files: LogFiles;
  readonly path: string;
  readonly signal: AbortSignal;
  /** How much is read at once. Absent = 1 MiB. */
  readonly chunkBytes?: number;
};

const headOf = async ({ files, path }: Asked, length: number): Promise<LogState['head']> => {
  const bytes = await files.readRange(path, 0, length);
  return bytes.length === 0
    ? null
    : { length: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
};

/** Whether the file is still the one that was read up to `offset`. */
const isSameFile = async (held: LogState, size: number, asked: Asked): Promise<boolean> =>
  held.head === null ||
  (size >= held.offset && (await headOf(asked, held.head.length))?.sha256 === held.head.sha256);

/** Where the whole lines of a chunk end, 0 = in none. A full chunk of one endless line is passed over. */
const linesEnd = (bytes: Uint8Array, chunkBytes: number): number => {
  const end = bytes.lastIndexOf(LINE_END) + 1;
  return end === 0 && bytes.length === chunkBytes ? bytes.length : end;
};

/** The held state with the facts of the next lines put on. */
const withFacts = (held: LogState, facts: readonly LogFact[]): LogState => {
  const { cutAtMs } = held;
  const first = cutAtMs === null ? 0 : facts.findIndex(({ atMs }) => atMs > cutAtMs);
  const counted = first === -1 ? [] : facts.slice(first);
  return {
    ...held,
    seen: foldFacts(held.seen, counted),
    latestAtMs: counted.reduce<number | null>(
      (latest, { atMs }) => Math.max(latest ?? 0, atMs),
      held.latestAtMs,
    ),
    cutAtMs: first === -1 ? cutAtMs : null,
  };
};

/** The state after the whole lines the file holds now. A read that throws leaves the caller its old state. */
export const readClientLog = async (held: LogState, asked: Asked): Promise<LogState> => {
  const { files, path, signal, chunkBytes = CHUNK_BYTES } = asked;
  const size = await files.fileSize(path);
  const same = await isSameFile(held, size, asked);
  const decoder = new TextDecoder('utf-8');
  const head = same ? held.head : null;
  let state: LogState = {
    ...held,
    offset: same ? held.offset : 0,
    // A cut or new file can hold lines that were read before: read again, they would look like a new character. It can be
    // met half-written, so the time stands in the state until a later line came.
    cutAtMs: same ? held.cutAtMs : held.latestAtMs,
    head: head ?? (await headOf(asked, HEAD_BYTES)),
  };
  while (state.offset < size) {
    signal.throwIfAborted();
    const length = Math.min(chunkBytes, size - state.offset);
    const bytes = await files.readRange(path, state.offset, length);
    const end = linesEnd(bytes, chunkBytes);
    if (end === 0) {
      break;
    }
    // A name cut out of the text is a slice that keeps the whole chunk in memory: the clone holds the words alone.
    const facts = structuredClone(factsOf(decoder.decode(bytes.subarray(0, end))));
    state = { ...withFacts(state, facts), offset: state.offset + end };
  }
  return state;
};
