// The daemon logger: Fastify's pino writing JSON lines to logs/daemon-<UTC day>.jsonl, every line through one redaction step (S7 R21).
import { join } from 'node:path';
import { destination, pino, stdSerializers } from 'pino';
import type { DestinationStream, Level, Logger } from 'pino';
import type { Clock } from '../adapters/clock.ts';

export type DaemonLog = {
  readonly logger: Logger;
  readonly droppedLines: () => number;
  readonly close: () => void;
};

export type LoggerOptions = {
  readonly dataDir: string;
  readonly token: string;
  readonly level: Level;
  readonly clock: Pick<Clock, 'nowMs'>;
};

type Sink = ReturnType<typeof destination>;
type DayStream = DestinationStream & { readonly dropped: () => number; readonly end: () => void };

const REDACTED = '[redacted]';
const MAX_DEPTH = 8;
const TOKEN_SHAPE = /^[0-9a-f]{64}$/;
// Header names whose values are secrets or request-identifying (S1 R26: no header value in a log): dropped wherever they are a key.
const SECRET_KEY = /^(x-apt-token|cookie|set-cookie|authorization|proxy-authorization|host)$/i;
// Keys whose raw value goes to a serializer: the serializer's output is scrubbed instead.
const SERIALIZED_KEYS = ['req', 'res', 'err'] as const;

const isPlainObject = (value: object): boolean => {
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === null || proto === Object.prototype;
};

// Copies a value with every secret key dropped and every occurrence of the token replaced.
// A class instance is never walked: its own fields (a raw socket, the raw headers) are unknown here.
const scrub = (value: unknown, token: string, depth: number): unknown => {
  if (typeof value === 'string') {
    return value.replaceAll(token, REDACTED);
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  if (depth >= MAX_DEPTH) {
    return '[depth]';
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => scrub(item, token, depth + 1));
  }
  if (!isPlainObject(value)) {
    return Object.prototype.toString.call(value);
  }
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (!SECRET_KEY.test(key)) {
      out[key] = scrub(item, token, depth + 1);
    }
  }
  return out;
};

const scrubTopLevel = (obj: Record<string, unknown>, token: string): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(obj)) {
    if (!SECRET_KEY.test(key)) {
      out[key] = SERIALIZED_KEYS.some((k) => k === key) ? item : scrub(item, token, 1);
    }
  }
  return out;
};

const readMember = (value: object, key: string): unknown => {
  const read: unknown = Reflect.get(value, key);
  return read;
};

const member = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null && key in value ? readMember(value, key) : undefined;

const pathOnly = (url: unknown): unknown =>
  typeof url === 'string' ? url.split('?', 1)[0] : undefined;

// The request serializer keeps the method and the path: never the query, a header or the peer address.
const serializers = (token: string): Readonly<Record<string, (value: unknown) => unknown>> => ({
  req: (req: unknown) =>
    scrub({ method: member(req, 'method'), url: pathOnly(member(req, 'url')) }, token, 0),
  res: (res: unknown) => ({ statusCode: member(res, 'statusCode') }),
  err: (err: unknown) =>
    scrub(err instanceof Error ? { ...stdSerializers.err(err) } : err, token, 0),
});

// TS-DATA-19: JSON escapes C0 controls itself; DEL, C1 controls (CSI U+009B), the bidi marks (U+061C, U+200E/F,
// U+202A-E, U+2066-9) and the line and paragraph separators pass it raw and steer a terminal or reorder a line read
// there. Only JSON strings can hold them, so the JSON escape keeps the line valid and the value unchanged.
const UNSAFE_IN_TERMINAL =
  /[\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu;
const escapeUnsafe = (line: string): string =>
  line.replace(
    UNSAFE_IN_TERMINAL,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );

const utcDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

// One sync destination per UTC day. A line that cannot be written is dropped and counted, the caller never sees a throw.
const createDayStream = (options: LoggerOptions): DayStream => {
  const state: { day: string; sink: Sink | null; dropped: number } = {
    day: '',
    sink: null,
    dropped: 0,
  };
  const openFor = (day: string): void => {
    state.sink?.end();
    state.sink = null;
    state.day = day;
    const sink = destination({
      dest: join(options.dataDir, 'logs', `daemon-${day}.jsonl`),
      mkdir: true,
      append: true,
      sync: true,
    });
    sink.on('error', () => {
      state.dropped += 1;
    });
    state.sink = sink;
  };
  const write = (line: string): void => {
    const day = utcDay(options.clock.nowMs());
    try {
      if (state.sink === null || state.day !== day) {
        openFor(day);
      }
      state.sink?.write(escapeUnsafe(line.replaceAll(options.token, REDACTED)));
    } catch {
      // The failure matrix: a failed write drops the line, never the request. The next line retries the open.
      state.dropped += 1;
      state.sink = null;
    }
  };
  return {
    write,
    dropped: () => state.dropped,
    end: () => {
      state.sink?.end();
      state.sink = null;
    },
  };
};

export const createLogger = (options: LoggerOptions): DaemonLog => {
  if (!TOKEN_SHAPE.test(options.token)) {
    throw new Error(
      'createLogger: the token must be 64 lower-case hex, or redaction cannot match it',
    );
  }
  const stream = createDayStream(options);
  const logger = pino(
    {
      level: options.level,
      base: null,
      timestamp: () => `,"time":${String(options.clock.nowMs())}`,
      serializers: serializers(options.token),
      formatters: {
        log: (obj) => scrubTopLevel(obj, options.token),
        bindings: (bindings) => scrubTopLevel(bindings, options.token),
      },
    },
    stream,
  );
  return { logger, droppedLines: stream.dropped, close: stream.end };
};
