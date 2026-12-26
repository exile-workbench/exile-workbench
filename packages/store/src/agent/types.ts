// The agent store's types (S34 R12-R17, S35 R2, R9): one agent_searches or agent_characters row as written and as read.
import type { Game, LeagueId, Result } from '@exile-workbench/contracts';
import type { StoreReadError, StoreWriteError } from '../errors.ts';

/** One `agent_searches` call (R17): a fresh call, a page fetch (`replayOf` the root) or a pure replay. */
export type AgentSearchDraft = {
  readonly ts: number;
  readonly league: LeagueId;
  /** R12: lower-hex sha256 of the canonical query. */
  readonly queryHash: string;
  /** R13: the hash of the body with every weighted-sum group's filters emptied, null without such a group. */
  readonly shapeHash: string | null;
  /** The canonical body. */
  readonly query: string;
  readonly top: number;
  readonly offset: number;
  readonly queryId: string | null;
  readonly total: number | null;
  /** JSON array of at most 100 ids; null on a pure replay or a page fetch. */
  readonly resultIds: string | null;
  /** JSON array of the fetched entries verbatim; null = no page. */
  readonly listings: string | null;
  readonly fetchError: string | null;
  readonly replayOf: number | null;
  readonly match: 'exact' | 'near' | null;
  readonly purpose: string;
  readonly build: string | null;
  readonly searches: number;
  readonly fetches: number;
};

/** A stored `agent_searches` row. */
export type AgentSearchRow = AgentSearchDraft & { readonly id: number };

type AgentSearchWindow = {
  readonly league: LeagueId;
  /** Rows with `ts` at or after this wall instant (ms). */
  readonly sinceTs: number;
};

/** `Store.agent.searches`: the search door only. Reads answer Err(store.read), never an empty answer, on a failure. */
export type AgentSearchesStore = {
  /** One row; answers its id. */
  readonly insert: (row: AgentSearchDraft) => Promise<Result<number, StoreWriteError>>;
  /** R12: the newest row of (league, queryHash) in the window holding the search's ids (the anchor), null when none. */
  readonly newestAnchor: (
    window: AgentSearchWindow & { readonly queryHash: string },
  ) => Result<AgentSearchRow | null, StoreReadError>;
  /** R13: anchors of (league, shapeHash) in the window, newest first, at most `limit`: the near match is the caller's. */
  readonly newestNear: (
    window: AgentSearchWindow & { readonly shapeHash: string; readonly limit: number },
  ) => Result<readonly AgentSearchRow[], StoreReadError>;
  /** R12: the root row and every row whose `replay_of` is it, newest first. */
  readonly rowsOf: (rootId: number) => Result<readonly AgentSearchRow[], StoreReadError>;
};

/** The GGG bodies an `agent_characters` row can hold (S35 R2, R6): PoE1's list, items and passives, PoE2's body. */
export type AgentCharacterHalf = 'list' | 'items' | 'passives' | 'body';

/** One `agent_characters` call (S35 R9): GGG's bytes only when this call fetched them. */
export type AgentCharacterDraft = {
  readonly ts: number;
  readonly game: Game;
  readonly account: string;
  /** Null = a list call. */
  readonly name: string | null;
  /** The HTTP status the door answered. */
  readonly status: number;
  readonly list: string | null;
  readonly items: string | null;
  readonly passives: string | null;
  readonly body: string | null;
  readonly fetchedAt: number | null;
  readonly replayOf: number | null;
  readonly refusal: string | null;
};

/** A stored `agent_characters` row. */
export type AgentCharacterRow = AgentCharacterDraft & { readonly id: number };

/** `Store.agent.characters`: the character doors only. */
export type AgentCharactersStore = {
  readonly insert: (row: AgentCharacterDraft) => Promise<Result<number, StoreWriteError>>;
  /** R2: the newest row of (game, account, name) at or after `sinceTs` that fetched `half`, null when none. */
  readonly freshOf: (key: {
    readonly game: Game;
    readonly account: string;
    readonly name: string | null;
    readonly half: AgentCharacterHalf;
    readonly sinceTs: number;
  }) => Result<AgentCharacterRow | null, StoreReadError>;
};

/** `Store.agent`. */
export type AgentStore = {
  readonly searches: AgentSearchesStore;
  readonly characters: AgentCharactersStore;
};
