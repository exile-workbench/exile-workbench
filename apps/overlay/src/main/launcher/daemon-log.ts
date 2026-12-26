// The daemon's own log as the supervisor reads it after an exit (S16 R26, R29): the last line written since the spawn and whether the daemon logged its own stop. Exports readDaemonLog over a tail-reading port, and the pure parseLogTail.
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseJsonText, type Result } from '@exile-workbench/contracts';
import { z } from 'zod';
import { failureOf } from '../error-text.ts';

/** What an exit's cause adds from the log: its last line since the spawn, and whether a `stopping` line was written. */
export type DaemonLogRead = { readonly lastLine: string | null; readonly stopping: boolean };

export const NO_LOG = { lastLine: null, stopping: false } as const satisfies DaemonLogRead;

// pino's line as the daemon writes it (apps/daemon/src/log/logger.ts): numeric time, msg, an optional serialized err.
const LineSchema = z.looseObject({
  time: z.number(),
  msg: z.string().optional(),
  err: z.looseObject({ message: z.string().optional() }).optional(),
});

/** The daemon's `stopping` line: its stop path logs it before a POST /shutdown or a signal ends the run (compose.ts). */
const STOPPING = 'stopping';
const LINE_CAP = 300;

const textOf = (line: z.infer<typeof LineSchema>): string => {
  const message = line.err?.message;
  const text = message === undefined ? (line.msg ?? '') : `${line.msg ?? ''}: ${message}`;
  return text.length > LINE_CAP ? `${text.slice(0, LINE_CAP)}...` : text;
};

/** The lines written at or after `sinceMs` (a line from an earlier run never counts), unparsable lines skipped. */
export const parseLogTail = (tail: string, sinceMs: number): DaemonLogRead => {
  const lines = tail
    .split('\n')
    .map((raw) => parseJsonText(raw.trim()))
    .flatMap((json) => {
      const line = json.ok ? LineSchema.safeParse(json.value) : null;
      return line?.success === true && line.data.time >= sinceMs ? [line.data] : [];
    });
  const last = lines.at(-1);
  return {
    lastLine: last === undefined ? null : textOf(last),
    stopping: lines.some((line) => line.msg === STOPPING),
  };
};

/** The profile folders a log line may name, read from the environment at the edge. */
export type ProfileEnv = { readonly localAppData: string; readonly userProfile: string };

/** This user's profile folders as Windows lays them out by default. */
const ownProfile = (): ProfileEnv => {
  const home = homedir();
  return { localAppData: join(home, 'AppData', 'Local'), userProfile: home };
};

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

/**
 * W6: a path under the profile carries the Windows user name; it leaves the overlay (a 502, the tray, a notification) as
 * `%LOCALAPPDATA%` or `%USERPROFILE%`, either slash, any case. The longer root goes first.
 */
export const privateText = (text: string, env: ProfileEnv): string =>
  (
    [
      ['localAppData', 'LOCALAPPDATA'],
      ['userProfile', 'USERPROFILE'],
    ] as const
  ).reduce((out, [key, name]) => {
    const root = env[key];
    if (root.length < 4) {
      return out;
    }
    const pattern = root
      .split(/[\\/]/u)
      .map((part) => escaped(part))
      .join('[\\\\/]');
    return out.replace(new RegExp(pattern, 'giu'), `%${name}%`);
  }, text);

/** A path of this machine as it may leave the overlay (W6). */
export const privatePath = (path: string): string => privateText(path, ownProfile());

/** Reads the end of a file, or why it could not. */
type ReadTail = (path: string) => Result<string, string>;

const TAIL_BYTES = 16_384;

/** The Adapter over node:fs: the last 16 KiB of the file, never the whole day's log. */
export const fileTail: ReadTail = (path) => {
  try {
    const fd = openSync(path, 'r');
    try {
      const size = fstatSync(fd).size;
      const length = Math.min(size, TAIL_BYTES);
      const bytes = Buffer.alloc(length);
      readSync(fd, bytes, 0, length, size - length);
      return { ok: true, value: bytes.toString('utf8') };
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    return failureOf(error);
  }
};

/** The UTC day file the daemon writes (`logs/daemon-<UTC day>.jsonl`), read since `sinceMs`. */
export const readDaemonLog = (read: {
  readonly dataDir: string;
  readonly sinceMs: number;
  readonly nowMs: number;
  readonly readTail: ReadTail;
  /** The profile folders to hide (W6); absent = this process's environment. */
  readonly env?: ProfileEnv;
}): DaemonLogRead => {
  const day = new Date(read.nowMs).toISOString().slice(0, 10);
  const tail = read.readTail(join(read.dataDir, 'logs', `daemon-${day}.jsonl`));
  // No log file yet (a start that failed before the logger) adds nothing to the exit's own cause.
  const found = tail.ok ? parseLogTail(tail.value, read.sinceMs) : NO_LOG;
  const env = read.env ?? ownProfile();
  return found.lastLine === null ? found : { ...found, lastLine: privateText(found.lastLine, env) };
};
