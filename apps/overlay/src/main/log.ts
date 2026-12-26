// The overlay main log (S6 R27): one text file per UTC day, `<dir>\main-<YYYY-MM-DD>.log`, every line passed through one redaction step.
import { appendFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const DAY_LENGTH = 10;
// The daemon token's shape (X42): any 64-hex run is dropped, so no code path can write the token here.
const TOKEN_SHAPE = /\b[0-9a-f]{64}\b/giu;

/** Appends text to a file, creating it and its folder. Met by mount.ts over fs. */
export type AppendText = (path: string, text: string) => void;

const utcDay = (ms: number): string => new Date(ms).toISOString().slice(0, DAY_LENGTH);

/** The log of `dir`: each line timestamped, written to the day file of `nowMs`. A write that fails is dropped, never thrown. */
export const createMainLog = (options: {
  readonly dir: string;
  readonly nowMs: () => number;
  readonly append: AppendText;
}): ((line: string) => void) => {
  return (line) => {
    const ms = options.nowMs();
    const text = line.replace(TOKEN_SHAPE, '[redacted]').replace(/\r?\n/gu, ' ');
    try {
      options.append(
        join(options.dir, `main-${utcDay(ms)}.log`),
        `${new Date(ms).toISOString()} ${text}\n`,
      );
    } catch {
      // The log is a diagnostic: a full disk or a locked file never stops the overlay.
    }
  };
};

// Async and queued: no synchronous disk write on Electron's main thread, the lines kept in order. `drained` settles once
// every line appended so far is on disk: the quit awaits it, or the lines of the last moments (a switch's) are lost.
export const createFileAppender = (): {
  readonly append: AppendText;
  readonly drained: () => Promise<void>;
} => {
  let tail: Promise<void> = Promise.resolve();
  return {
    append: (path, text) => {
      tail = tail
        .then(async () => {
          await mkdir(dirname(path), { recursive: true });
          await appendFile(path, text, 'utf8');
        })
        .catch(() => undefined);
    },
    drained: async () => tail,
  };
};
