// The league watch (S16 R36, R37, R39, amendment of 09.12.2026): each game's trade-site league list, held from the last
// good read through the trade client (its memo and the bank), and the game's configured league judged against it.
// Unknown is never "no longer listed": `listed` reads null until a list is held.
import {
  challengeLeagueOf,
  isLeagueOrVariant,
  type Game,
  type LeagueWatch,
  type LeagueWatches,
  type PoeLeaguesAnswer,
  type Result,
} from '@exile-workbench/contracts';
import type {
  PluginLeague as HeldLeague,
  PluginLeagues as HeldLeagues,
} from '@exile-workbench/plugin-api';
import type { EpochKeeper } from './league-epoch.ts';

const dateOf = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** S48 D-S48-14: GGG's PoE1 list carries `startAt` and `endAt` beside what APT reads; PoE2's trade list carries none. */
export const datedOf = (answer: PoeLeaguesAnswer): readonly HeldLeague[] =>
  answer.map((league) => ({
    name: league.id,
    startAt: dateOf(league['startAt']),
    endAt: dateOf(league['endAt']),
  }));

/** One read of a game's list: the ids in GGG's order and the held answer's age, or why there is none. */
export type ListRead = {
  readonly ids: readonly string[];
  /** S48 R27: the leagues with their dates; absent = the source has none. */
  readonly leagues?: readonly HeldLeague[];
  /** The client served a held answer this old (its memo, S3 R26); 0 for a fresh read. */
  readonly ageMs: number;
  /** The refresh that failed while the client served its held answer, null after a good read. */
  readonly error: string | null;
};

/** `watch`: the schedule's read, served from the client's memo while fresh. `switch`: R38's forced read at a click. */
export type ListReadMode = 'watch' | 'switch';

export type LeagueWatchDeps = {
  readonly readList: (game: Game, mode: ListReadMode) => Promise<Result<ListRead, string>>;
  readonly configured: (game: Game) => string | null;
  readonly wallMs: () => number;
  /** The daemon's monotonic clock: R38's forced-read gap. */
  readonly monoMs: () => number;
  /** R39: the dismissed name per game as stored (A5), and its write. */
  readonly dismissed: {
    readonly get: (game: Game) => string | null;
    readonly put: (game: Game, league: string) => Promise<void>;
  };
  /** A16: each good read's ids go to the league epoch. Absent: no epoch, `epochMs` reads null. */
  readonly epochs?: EpochKeeper;
};

export type LeagueWatchRunner = {
  /**
   * Reads both games' lists once. Never throws: a failure is the game's state. True when no read that asked the site
   * failed (review N3: a failed one makes the next read an hour later).
   */
  readonly refresh: () => Promise<boolean>;
  readonly view: (game: Game) => LeagueWatch;
  readonly views: () => LeagueWatches;
  /** R38: the held list's ids, null while the list is unknown. */
  readonly listOf: (game: Game) => readonly string[] | null;
  /**
   * R38 (amendment of 10.12.2026): one fresh read of the game's list past the memo. Null when a fresh list is held now,
   * else the failure's one-line reason (the held list kept).
   */
  readonly reread: (game: Game) => Promise<string | null>;
  /**
   * Review W3 (amendment of 10.12.2026): true while a game whose trade module asks the site holds no list or a list
   * with no challenge league; the schedule then retries a failed read at its own pace, not after an hour.
   */
  readonly awaitingChallenge: () => boolean;
  /** R39: stores the dismissal of the game's offered league; false when `league` is not offered now. */
  readonly dismiss: (game: Game, league: string) => Promise<boolean>;
  /** A16: wall ms the game's set of listed ids last changed, null before any list was held or stored. */
  readonly epochMs: (game: Game) => number | null;
  /** S48 R27: the held list with each league's dates, from memory. */
  readonly heldOf: (game: Game) => HeldLeagues;
};

type GameState = {
  held: {
    readonly ids: readonly string[];
    readonly leagues: readonly HeldLeague[] | undefined;
    readonly atMs: number;
  } | null;
  unknownSinceMs: number;
  error: string | null;
  /** Monotonic: when the site last answered the held list, or a forced read last asked it; null before either. */
  askedAtMono: number | null;
  /** The forced read in flight: concurrent rereads join it (review W2). */
  rereading: Promise<string | null> | null;
};

/**
 * Review W2 (amendment of 10.12.2026): a forced read within this long of the last answer or forced read is skipped, the
 * held state answering: at most 2 forced reads a minute per game, whatever the clicks.
 */
export const REREAD_GAP_MS = 30_000;

const GAMES = ['poe1', 'poe2'] as const satisfies readonly Game[];

/** The read of a game whose trade module is off: no request was made, so it never slows the reads (review N3). */
export const TRADE_OFF = 'the trade module is off';

const offeredOf = (ids: readonly string[], configured: string): string | null => {
  const challenge = challengeLeagueOf(ids);
  return challenge === null || (configured !== '' && isLeagueOrVariant(configured, challenge))
    ? null
    : challenge;
};

/** R37: one game's watch from its state; unknown is never "no longer listed". */
const viewOf = (
  state: GameState,
  configured: string,
  dismissedName: string | null,
): LeagueWatch => {
  if (state.held === null) {
    return {
      configured,
      list: 'unknown',
      listed: null,
      offered: null,
      dismissed: false,
      readAtMs: null,
      unknownSinceMs: state.unknownSinceMs,
      error: state.error,
    };
  }
  const offered = offeredOf(state.held.ids, configured);
  return {
    configured,
    list: 'known',
    listed: configured === '' ? null : state.held.ids.includes(configured),
    offered,
    dismissed: offered !== null && dismissedName === offered,
    readAtMs: Math.round(state.held.atMs),
    unknownSinceMs: null,
    error: state.error,
  };
};

/** A good read as held: its wall time is `nowMs` less the age the client served it at. */
const heldFrom = (read: ListRead, nowMs: number): NonNullable<GameState['held']> => ({
  ids: read.ids,
  leagues: read.leagues,
  atMs: nowMs - read.ageMs,
});

/** S48 R27: the game's held list in GGG's order, each league with the dates its read carried, null dates without. */
const heldLeaguesOf = (state: GameState, view: LeagueWatch): HeldLeagues => {
  const dated = new Map(state.held?.leagues?.map((league) => [league.name, league]));
  const leagues =
    state.held?.ids.map((name) => dated.get(name) ?? { name, startAt: null, endAt: null }) ?? null;
  const { configured, listed, readAtMs } = view;
  return { configured, listed, readAtMs, leagues };
};

/** Review W3: a game that asks the site and holds no list, or one with no challenge league. */
const awaitsChallenge = (state: GameState): boolean =>
  state.error !== TRADE_OFF && (state.held === null || challengeLeagueOf(state.held.ids) === null);

export const createLeagueWatch = (deps: LeagueWatchDeps): LeagueWatchRunner => {
  const startMs = deps.wallMs();
  const states: Record<Game, GameState> = {
    poe1: { held: null, unknownSinceMs: startMs, error: null, askedAtMono: null, rereading: null },
    poe2: { held: null, unknownSinceMs: startMs, error: null, askedAtMono: null, rereading: null },
  };

  /** One read into the game's state: null after a good read, else the failure (a held list kept beside it). */
  const readOne = async (game: Game, mode: ListReadMode): Promise<string | null> => {
    const state = states[game];
    const read = await deps.readList(game, mode);
    const nowMono = deps.monoMs();
    if (mode === 'switch') {
      state.askedAtMono = nowMono;
    }
    if (!read.ok) {
      // A failed read keeps the last good list (R36): its age shows in readAtMs.
      state.error = read.error;
      return read.error;
    }
    state.held = heldFrom(read.value, deps.wallMs());
    state.error = read.value.error;
    state.askedAtMono = Math.max(state.askedAtMono ?? -Infinity, nowMono - read.value.ageMs);
    await deps.epochs?.mark(game, state.held.ids, state.held.atMs);
    return read.value.error;
  };

  /** R38, review W2: one forced read per REREAD_GAP_MS per game, concurrent callers on the one in flight. */
  const reread = async (game: Game): Promise<string | null> => {
    const state = states[game];
    if (state.rereading !== null) {
      return state.rereading;
    }
    if (state.askedAtMono !== null && deps.monoMs() - state.askedAtMono < REREAD_GAP_MS) {
      return state.error;
    }
    const flight = readOne(game, 'switch').finally(() => {
      state.rereading = null;
    });
    state.rereading = flight;
    return flight;
  };

  const view = (game: Game): LeagueWatch =>
    viewOf(states[game], deps.configured(game) ?? '', deps.dismissed.get(game));

  return {
    refresh: async () =>
      (await Promise.all(GAMES.map(async (game) => readOne(game, 'watch')))).every(
        (error) => error === null || error === TRADE_OFF,
      ),
    reread,
    awaitingChallenge: () => GAMES.some((game) => awaitsChallenge(states[game])),
    view,
    views: () => ({ poe1: view('poe1'), poe2: view('poe2') }),
    listOf: (game) => states[game].held?.ids ?? null,
    epochMs: (game) => deps.epochs?.epochMs(game) ?? null,
    heldOf: (game) => heldLeaguesOf(states[game], view(game)),
    dismiss: async (game, league) => {
      if (view(game).offered !== league) {
        return false;
      }
      await deps.dismissed.put(game, league);
      return true;
    },
  };
};
