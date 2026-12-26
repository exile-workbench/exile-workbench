// S34 R8, R9, R12-R14: the search door's collaborators (ports declared by shape, ADR-0003) and one call's ask.
import type {
  AgentSearchAnswer,
  AgentSearchRequest,
  Game,
  LeagueId,
  Rates,
  Result,
} from '@exile-workbench/contracts';
import type { BankLog, MonotonicClock, WallClock } from '../../bank/types.ts';
import type { AgentArchiveLine } from '../archive-line.ts';
import type { HourCounter } from '../hour-counters.ts';
import type { AgentDoorOutcome } from '../refusal.ts';
import type { FailureContext, SearchSender, Searched } from './fresh.ts';
import type { SearchRow, SearchRowDraft } from './replay-plan.ts';

export type StoreError = { readonly code: string; readonly detail?: string };

/** `Store.agent.searches` by shape (the store's `AgentSearchesStore`); the door never imports the store. */
export type AgentSearchRows = {
  readonly insert: (row: SearchRowDraft) => Promise<Result<number, StoreError>>;
  readonly newestAnchor: (w: {
    readonly league: LeagueId;
    readonly sinceTs: number;
    readonly queryHash: string;
  }) => Result<SearchRow | null, StoreError>;
  readonly newestNear: (w: {
    readonly league: LeagueId;
    readonly sinceTs: number;
    readonly shapeHash: string;
    readonly limit: number;
  }) => Result<readonly SearchRow[], StoreError>;
  readonly rowsOf: (rootId: number) => Result<readonly SearchRow[], StoreError>;
};

/** The door's collaborators for one game; the module builds one per game and owns `inFlight`. */
export type AgentSearchDeps = {
  readonly game: Game;
  /** `leagueOf(game)`: null = unset (R4). */
  readonly league: LeagueId | null;
  readonly trade: SearchSender;
  readonly store: AgentSearchRows;
  /** R8: null while the game's store is writable, else the reason it is not. */
  readonly unwritable: () => string | null;
  /** The game's current rates (PoE1 S23's, PoE2 S8's); null = none. */
  readonly rates: () => Rates | null;
  /** R9: both games share one pair. */
  readonly counters: { readonly search: HourCounter; readonly fetch: HourCounter };
  /** R8: appends the call's line; an append failure is the caller's to log and count, never thrown here. */
  readonly archive: (line: AgentArchiveLine) => void;
  readonly clock: { readonly mono: MonotonicClock; readonly wall: WallClock };
  readonly gateMs: FailureContext['gateMs'];
  /** The session values GGG may echo (the cookie). */
  readonly secrets: () => readonly string[];
  /** The daemon's stop: a sent request completes unless the daemon stops. */
  readonly stop: AbortSignal;
  /** R14: one promise per (league, key) in flight, owned by the module instance. */
  readonly inFlight: Map<string, Promise<unknown>>;
  readonly log: Pick<BankLog, 'warn'>;
};

export type SearchOutcome = AgentDoorOutcome<AgentSearchAnswer>;

/** One call's question, read once. */
export type Ask = {
  readonly request: AgentSearchRequest;
  readonly league: LeagueId;
  readonly canonical: string;
  readonly queryHash: string;
  readonly shapeHash: string | null;
  readonly top: number;
  readonly offset: number;
  readonly maxAgeMinutes: number;
  /** Wall ms at arrival: the row's `ts` and the window's end. */
  readonly now: number;
};

/** What one call has sent so far: the deadline's answer reads it (R7). */
export type Progress = {
  readonly searchSent: () => void;
  readonly fetchSent: () => void;
  readonly searched: (s: Searched) => void;
  readonly read: () => {
    readonly searchSent: boolean;
    readonly fetchSent: boolean;
    readonly searched: Searched | null;
  };
};

export const createProgress = (): Progress => {
  const state: { searchSent: boolean; fetchSent: boolean; searched: Searched | null } = {
    searchSent: false,
    fetchSent: false,
    searched: null,
  };
  return {
    searchSent: () => {
      state.searchSent = true;
    },
    fetchSent: () => {
      state.fetchSent = true;
    },
    searched: (s) => {
      state.searched = s;
    },
    read: () => ({ ...state }),
  };
};

/** One call's sends: the withdraw signal (caller and deadline) and its progress. */
export type Sending = { readonly withdraw: AbortSignal; readonly progress: Progress };
