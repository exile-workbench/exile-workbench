// openReadOnly (S9 R35): the stamp check, then one read-only connection and the heavy reads on it. No lock, migration, settings, writer, archive or worker.
import { join } from 'node:path';
import type { Game, Result } from '@exile-workbench/contracts';
import type { StoreClocks, StoreLogger } from './deps.ts';
import type { StoreOpenError } from './errors.ts';
import { runInThread } from './read-worker/in-thread.ts';
import { HEAVY_READS } from './read-worker/registry.ts';
import type { HeavyReadRegistry, Reads } from './read-worker/types.ts';
import { openReadConnection } from './read-conn.ts';
import { checkGame } from './store-game.ts';

export type ReadOnlyStore = {
  readonly reads: Reads;
  readonly close: () => void;
};

type ReadOnlyOptions = {
  readonly dataDir: string;
  readonly game: Game;
  readonly clocks: StoreClocks;
  readonly logger: StoreLogger;
};

/** Ok only on a file stamped with `game`: absent or unstamped answers store.open, another stamp store.wrong_game. */
export const openReadOnly = (opts: ReadOnlyOptions): Result<ReadOnlyStore, StoreOpenError> =>
  openReadOnlyServing(opts, HEAVY_READS);

/** `openReadOnly` serving `registry` instead of HEAVY_READS: the package-internal seam a test passes its reads through. */
export const openReadOnlyServing = (
  opts: ReadOnlyOptions,
  registry: HeavyReadRegistry,
): Result<ReadOnlyStore, StoreOpenError> => {
  const path = join(opts.dataDir, `state-${opts.game}.db`);
  const check = checkGame(path, opts.game);
  if (!check.ok) {
    return check;
  }
  if (check.value !== 'stamped') {
    return {
      ok: false,
      error: { code: 'store.open', detail: `${path}: ${check.value}, no ${opts.game} store` },
    };
  }
  const conn = openReadConnection(path, opts.clocks, opts.logger);
  if (!conn.ok) {
    return conn;
  }
  const reads = runInThread({
    conn: conn.value,
    registry,
    clocks: opts.clocks,
  });
  return { ok: true, value: { reads, close: conn.value.close } };
};
