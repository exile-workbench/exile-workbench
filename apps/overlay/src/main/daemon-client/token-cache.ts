// The daemon token cache (S6 R26, X42): overlay main's one copy of <dataDir>\daemon-token, read on first use, cleared on a 401.
import { join } from 'node:path';
import type { Result } from '@exile-workbench/contracts';

const TOKEN_FILE = 'daemon-token';
const TOKEN_SHAPE = /^[0-9a-f]{64}$/u;

/** Reads a whole text file: its text, or the read error's message. Met by main's composition root (this folder has no disk access). */
export type ReadText = (path: string) => Result<string, string>;

export type TokenCache = {
  /** The cached token, else the file read now: the token, or why there is none (never the file's bytes). */
  readonly get: () => Result<string, string>;
  /** Drops the cached token, so the next get reads the file again. */
  readonly clear: () => void;
};

/** The token of the daemon serving `dataDir`, held in memory until a 401 clears it. */
export const createTokenCache = (options: {
  readonly dataDir: string;
  readonly readText: ReadText;
}): TokenCache => {
  const path = join(options.dataDir, TOKEN_FILE);
  let cached: string | null = null;
  const get = (): Result<string, string> => {
    if (cached !== null) {
      return { ok: true, value: cached };
    }
    const text = options.readText(path);
    if (!text.ok) {
      return { ok: false, error: `daemon token unreadable: ${text.error}` };
    }
    if (!TOKEN_SHAPE.test(text.value)) {
      return { ok: false, error: 'daemon token file is not 64 lower-case hex characters' };
    }
    cached = text.value;
    return { ok: true, value: cached };
  };
  return {
    get,
    clear: () => {
      cached = null;
    },
  };
};
