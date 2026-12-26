// The daemon day file's tail (S15a R12-R15): the file names, one line parsed, the level and needle filter, and the backward scan over a byte port.
import {
  LOG_LEVEL_WORDS,
  parseJsonText,
  type LogLevelWord,
  type LogLine,
} from '@exile-workbench/contracts';

/** A daemon day file's name, its UTC day captured (the logger's own name, `logger.ts`). */
const LOG_FILE_PATTERN = /^daemon-(\d{4}-\d{2}-\d{2})\.jsonl$/;
export const TAIL_CHUNK_BYTES = 65_536;
export const TAIL_MAX_BYTES = 8_388_608;
const LOG_TEXT_MAX = 2000;

/** What the scan reads of one file: its size and a byte range, fewer bytes at its end. */
export type TailPort = {
  readonly size: () => Promise<number>;
  readonly read: (start: number, length: number) => Promise<Uint8Array>;
};

export type TailQuery = {
  readonly level: LogLevelWord;
  readonly contains?: string;
  readonly n: number;
};

export type TailAnswer = {
  readonly lines: readonly LogLine[];
  readonly scannedBytes: number;
  readonly truncated: boolean;
  readonly unreadable: number;
};

export const logFileName = (day: string): string => `daemon-${day}.jsonl`;

// ISO days compare by code unit order, no locale: the later day first.
const newestFirst = (a: string, b: string): number => Number(a < b) - Number(a > b);

/** The days of the names that are day files, newest first (R12): any other name is skipped. */
export const logDaysOf = (names: readonly string[]): string[] =>
  names
    .map((name) => LOG_FILE_PATTERN.exec(name)?.[1])
    .filter((day): day is string => day !== undefined)
    .sort(newestFirst);

// pino's number: 10 trace .. 60 fatal, any other value none.
const levelOf = (value: unknown): LogLevelWord | undefined =>
  typeof value === 'number' && value % 10 === 0 ? LOG_LEVEL_WORDS[value / 10 - 1] : undefined;

const isRestKey = (key: string): boolean => !['time', 'level', 'msg', 'module'].includes(key);

const cut = (text: string): string =>
  text.length > LOG_TEXT_MAX ? `${text.slice(0, LOG_TEXT_MAX)}...` : text;

const stringOr = (value: unknown, other: unknown): string | null => {
  if (typeof value === 'string') {
    return value;
  }
  return typeof other === 'string' ? other : null;
};

const restOf = (members: Record<string, unknown>): string =>
  Object.entries(members)
    .filter(([key]) => isRestKey(key))
    .map(([key, value]) => `${key}=${typeof value === 'string' ? value : JSON.stringify(value)}`)
    .join(' ');

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** One day file line as a LogLine (R14), null for a line that is not an object, has no finite time or an unknown level. */
export const parseLogLine = (text: string, offset: number): LogLine | null => {
  const parsed = parseJsonText(text);
  if (!parsed.ok || !isObject(parsed.value)) {
    return null;
  }
  const members = parsed.value;
  const level = levelOf(members['level']);
  const time = members['time'];
  if (level === undefined || typeof time !== 'number' || !Number.isFinite(time)) {
    return null;
  }
  const msg = stringOr(members['msg'], null);
  return {
    offset,
    time,
    level,
    module: stringOr(members['module'], members['part']),
    msg: msg === null ? null : cut(msg),
    rest: cut(restOf(members)),
  };
};

const levelRank = (level: LogLevelWord): number => LOG_LEVEL_WORDS.indexOf(level);

/** A line at or above the minimum level whose msg, module or rest, each alone and lower-cased, holds the needle (R15). */
export const matchesLog = (
  line: LogLine,
  q: { readonly level: LogLevelWord; readonly contains?: string },
): boolean => {
  if (levelRank(line.level) < levelRank(q.level)) {
    return false;
  }
  const needle = q.contains?.toLowerCase();
  return (
    needle === undefined ||
    [line.msg, line.module, line.rest].some(
      (field) => field !== null && field.toLowerCase().includes(needle),
    )
  );
};

const NEWLINE = 0x0a;

const joinBytes = (head: Uint8Array, tail: Uint8Array): Uint8Array => {
  const out = new Uint8Array(head.length + tail.length);
  out.set(head, 0);
  out.set(tail, head.length);
  return out;
};

const newlinesOf = (bytes: Uint8Array): number[] => {
  const ends: number[] = [];
  for (let i = bytes.indexOf(NEWLINE); i !== -1; i = bytes.indexOf(NEWLINE, i + 1)) {
    ends.push(i);
  }
  return ends;
};

type Scan = {
  /** One chunk at file offset `start`: its complete lines newest first, its head kept for the next older chunk. */
  readonly chunk: (bytes: Uint8Array, start: number) => void;
  /** The file's start reached: the kept head is the line at offset 0. */
  readonly atStart: () => void;
  readonly full: () => boolean;
  /** The answer once the scan stopped at file offset `start` of a file of `size` bytes. */
  readonly answer: (size: number, start: number) => TailAnswer;
};

// The scan's state: `carry` = the bytes of a line whose end is known and whose start lies in an older chunk,
// `tailKnown` false until the first newline (the bytes after the file's last newline are a line being written).
const createScan = (q: TailQuery): Scan => {
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const found: LogLine[] = [];
  const state: { carry: Uint8Array; tailKnown: boolean; unreadable: number } = {
    carry: new Uint8Array(0),
    tailKnown: false,
    unreadable: 0,
  };
  const full = (): boolean => found.length >= q.n;
  const take = (bytes: Uint8Array, offset: number): void => {
    const line = parseLogLine(decoder.decode(bytes), offset);
    if (line === null) {
      state.unreadable += 1;
    } else if (matchesLog(line, q)) {
      found.push(line);
    }
  };
  const chunk = (piece: Uint8Array, start: number): void => {
    const bytes = joinBytes(piece, state.carry);
    const ends = newlinesOf(piece);
    const bounds = state.tailKnown ? [...ends, bytes.length] : ends;
    state.tailKnown ||= ends.length > 0;
    for (let i = bounds.length - 1; i > 0 && !full(); i -= 1) {
      const from = (bounds[i - 1] ?? 0) + 1;
      take(bytes.subarray(from, bounds[i]), start + from);
    }
    state.carry = state.tailKnown ? bytes.subarray(0, bounds[0] ?? 0) : new Uint8Array(0);
  };
  const atStart = (): void => {
    if (!full() && state.carry.length > 0) {
      take(state.carry, 0);
    }
  };
  const answer = (size: number, start: number): TailAnswer => ({
    lines: found.toReversed(),
    scannedBytes: size - start,
    truncated: start > 0 && !full(),
    unreadable: state.unreadable,
  });
  return { chunk, atStart, full, answer };
};

/** The last n matches of a day file, oldest first, read backwards in chunks up to the byte cap (R13). */
export const readLogTail = async (port: TailPort, q: TailQuery): Promise<TailAnswer> => {
  const scan = createScan(q);
  const size = await port.size();
  let start = size;
  while (start > 0 && !scan.full() && size - start < TAIL_MAX_BYTES) {
    const length = Math.min(TAIL_CHUNK_BYTES, start, TAIL_MAX_BYTES - (size - start));
    start -= length;
    scan.chunk(await port.read(start, length), start);
  }
  if (start === 0) {
    scan.atStart();
  }
  return scan.answer(size, start);
};
