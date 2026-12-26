// One game's client log, looked at again and again (S48 R37, R38): where it stands, what was read of it, and the store that holds both over a restart.
import type { Result } from '@exile-workbench/contracts';
import {
  NOTHING_READ,
  readClientLog,
  type LogFiles,
  type LogState,
} from '@exile-workbench/game-data';
import { describeFsError } from '../../adapters/fs.ts';

type LogWatch = {
  readonly seen: () => LogState['seen'];
  /** Reads what was added. True when something was. It rejects for nothing about the file. */
  readonly look: (signal: AbortSignal) => Promise<boolean>;
};

type Deps = {
  readonly files: LogFiles;
  /** The log's path, null when the game is not installed. */
  readonly find: (signal: AbortSignal) => Promise<string | null>;
  readonly kept: {
    readonly read: () => Result<LogState | null, string>;
    readonly write: (state: LogState) => void;
  };
  readonly monoMs: () => number;
  readonly unread: (reason: string) => void;
};

/** A log that is not there is searched for again this often: each search is a child process. */
const FIND_AGAIN_MS = 3_600_000;
/** Lines that name nobody move the place alone: it is written once this much passed. Read twice, they change nothing. */
const WRITE_EVERY_BYTES = 1_048_576;

const createPlace = ({ find, monoMs }: Pick<Deps, 'find' | 'monoMs'>) => {
  let path: string | null = null;
  let isThere = false;
  let findAtMs = 0;
  return {
    now: async (signal: AbortSignal): Promise<string | null> => {
      if (!isThere && monoMs() >= findAtMs) {
        findAtMs = monoMs() + FIND_AGAIN_MS;
        path = await find(signal);
      }
      return path;
    },
    found: (there: 'there' | 'absent'): void => {
      isThere = there === 'there';
    },
  };
};

export const createLogWatch = (deps: Deps): LogWatch => {
  const place = createPlace(deps);
  const told = new Set<string>();
  let state: LogState | null = null;
  let writtenOffset = 0;

  // Null while the store cannot be read: nothing is read then, or it would be written over what it holds.
  const held = (): LogState | null => {
    const stored = state === null ? deps.kept.read() : null;
    if (stored?.ok === true) {
      state = stored.value ?? NOTHING_READ;
      writtenOffset = state.offset;
    }
    return state;
  };

  const hold = (before: LogState, after: LogState): void => {
    state = after;
    const moved = Math.abs(after.offset - writtenOffset);
    if (after.seen !== before.seen || moved >= WRITE_EVERY_BYTES) {
      writtenOffset = after.offset;
      deps.kept.write(after);
    }
  };

  const failed = (error: unknown, signal: AbortSignal): void => {
    const reason = describeFsError(error);
    if (reason === 'ENOENT') {
      place.found('absent');
    }
    if (!signal.aborted && !told.has(reason)) {
      told.add(reason);
      deps.unread(reason);
    }
  };

  return {
    seen: () => held()?.seen ?? [],
    look: async (signal) => {
      const before = held();
      let after = before;
      try {
        const path = before === null ? null : await place.now(signal);
        if (before !== null && path !== null) {
          after = await readClientLog(before, { files: deps.files, path, signal });
          place.found('there');
        }
      } catch (error) {
        failed(error, signal);
      }
      if (before === null || after === null || after.offset === before.offset) {
        return false;
      }
      hold(before, after);
      return true;
    },
  };
};
