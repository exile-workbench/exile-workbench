// The league epoch (S16 A16, amendment of 11.12.2026): GGG's list carries no league identity, and a reused permanent name
// can name a new economy (PoE2 1.0: `Standard`). Per game the set of listed permanent ids (A15) and the wall time of the
// read that first held it, kept in PoE2's store meta; a price run stored before it is no cache hit.
import { parseJsonText, type Game } from '@exile-workbench/contracts';
import { isPermanentLeague } from '@exile-workbench/contracts/challenge-league';
import { z } from 'zod';
import type { BaseContext } from '../../define-module.ts';

export type LeagueEpoch = {
  /** The listed permanent ids, distinct and sorted, as JSON. */
  readonly ids: string;
  /** Wall ms of the read that first held this set; 0 for a set adopted with nothing before it. */
  readonly atMs: number;
};

/** A game's stored epoch: one, none ever written, or a value (or a read) that failed. */
export type StoredEpoch = LeagueEpoch | 'none' | 'unreadable';

export type EpochStore = {
  readonly get: (game: Game) => StoredEpoch;
  readonly put: (game: Game, epoch: LeagueEpoch) => Promise<void>;
};

export type EpochKeeper = {
  /**
   * The epoch's wall time, always finite: 0 with none, the keeper's start while the stored one does not read, a new
   * set's read time at once (its write retried each read).
   */
  readonly epochMs: (game: Game) => number;
  /** One good read's ids at the held answer's time; never throws: a failed write is logged and retried next read. */
  readonly mark: (game: Game, ids: readonly string[], atMs: number) => Promise<void>;
};

/**
 * With nothing stored: PoE2's first read starts an epoch unless it holds only its permanent ids before 1.0
 * (`fixtures/trade2-leagues-2026-12-09.json`, read 09.12.2026), since the daemon may first read the list after 1.0
 * renamed `Standard`'s economy; PoE1 adopts its first set at 0 (no PoE1 rename is known).
 */
const PERMANENT_BEFORE_1_0 = '["Hardcore","Standard"]';

/** Whether a set unlike the stored one starts an epoch now, or (nothing stored) is adopted at 0. */
const startsEpoch = (stored: LeagueEpoch | 'none', game: Game, set: string): boolean =>
  stored !== 'none' || (FIRST_READ_STARTS[game] && set !== PERMANENT_BEFORE_1_0);

const FIRST_READ_STARTS = { poe1: false, poe2: true } as const satisfies Record<Game, boolean>;

const EPOCH_KEY = (game: Game): string => `settings.league-epoch.${game}`;
const LeagueEpochSchema = z.strictObject({ ids: z.string(), atMs: z.int().nonnegative() });

const absentOf = (value: string | null): 'none' | 'unreadable' =>
  value === null ? 'none' : 'unreadable';

/** A meta value as an epoch: absent is none, bad JSON or a bad shape is unreadable. */
const storedOf = (value: string | null): StoredEpoch => {
  const text = value === null ? null : parseJsonText(value);
  const parsed = text?.ok === true ? LeagueEpochSchema.safeParse(text.value) : null;
  return parsed?.success === true ? parsed.data : absentOf(value);
};

/** The epoch store over PoE2's meta (A5's store, beside the dismissal). */
export const metaEpochStore = (
  meta: Pick<BaseContext['store']['meta'], 'get' | 'putDurable'>,
): EpochStore => ({
  get: (game) => {
    const got = meta.get(EPOCH_KEY(game));
    return got.ok ? storedOf(got.value) : 'unreadable';
  },
  put: async (game, epoch) => meta.putDurable(EPOCH_KEY(game), JSON.stringify(epoch)),
});

/** The held epoch when its set is `set` already, else the set's new epoch (A16: read time, or 0 when adopted). */
const nextEpoch = (
  held: LeagueEpoch | 'none',
  read: { readonly game: Game; readonly set: string; readonly atMs: number },
): LeagueEpoch => {
  const { game, set, atMs } = read;
  if (held !== 'none' && held.ids === set) {
    return held;
  }
  return { ids: set, atMs: startsEpoch(held, game, set) ? Math.round(atMs) : 0 };
};

/** The game's epoch in memory: none, or one (stored, or `unwritten` until a write holds it). */
type Held = { epoch: LeagueEpoch | 'none'; unwritten: boolean };

/**
 * Review W1 (11.12.2026): the epoch is always a finite time, never "nothing servable" for good. An unreadable stored
 * epoch counts as one at the keeper's start: everything recorded before this process started may be another economy,
 * anything after serves; the first read then starts a real one.
 */
export const createEpochKeeper = (
  store: EpochStore,
  warn: (fields: object, msg: string) => void,
  startMs: number,
): EpochKeeper => {
  const heldOf = (game: Game): Held => {
    const stored = store.get(game);
    if (stored === 'unreadable') {
      warn({ game }, 'settings.league-epoch-unreadable');
      return { epoch: { ids: '', atMs: Math.round(startMs) }, unwritten: false };
    }
    return { epoch: stored, unwritten: false };
  };
  const held: Record<Game, Held> = { poe1: heldOf('poe1'), poe2: heldOf('poe2') };
  /** W3: a failed write is logged and left `unwritten`, so the next read writes again. */
  const writeHeld = async (game: Game, epoch: LeagueEpoch): Promise<void> => {
    try {
      await store.put(game, epoch);
      held[game].unwritten = false;
    } catch (error) {
      warn({ err: error, game }, 'settings.league-epoch-write-failed');
    }
  };
  return {
    epochMs: (game) => {
      const { epoch } = held[game];
      return epoch === 'none' ? 0 : epoch.atMs;
    },
    mark: async (game, ids, atMs) => {
      // Distinct ids never compare equal: an ordinal order needs no 0 branch.
      const permanent = [...new Set(ids.filter(isPermanentLeague))].toSorted((a, b) =>
        a < b ? -1 : 1,
      );
      if (permanent.length === 0) {
        return;
      }
      const entry = held[game];
      // A new set holds in memory at once (W1: the readers keep a finite epoch); its write is retried each read.
      const epoch = nextEpoch(entry.epoch, { game, set: JSON.stringify(permanent), atMs });
      if (epoch !== entry.epoch) {
        entry.epoch = epoch;
        entry.unwritten = true;
      }
      if (entry.unwritten) {
        await writeHeld(game, epoch);
      }
    },
  };
};
