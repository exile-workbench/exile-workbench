// The trade2 client's own types (S3 spec `data`, `inputs`, `outputs`): every later client task imports them from here.
import type {
  CurrencyId,
  ListingId,
  PoeLeaguesAnswer,
  Priority,
  Result,
  StashItemsAnswer,
  Trade2DataAnswer,
  Trade2ExchangeAnswer,
  Trade2FetchAnswer,
  Trade2HistoryAnswer,
  Trade2LeaguesAnswer,
  Trade2Listing,
  Trade2SearchAnswer,
  TradeError,
} from '@exile-workbench/contracts';
import type { RefusalReason, TransportFailure } from '../bank/types.ts';

/** The request kinds of R1, as the archive record names them. */
export type RequestKind =
  'search' | 'fetch' | 'exchange' | 'leagues' | 'trade-data' | 'history' | 'account' | 'stash';

/** S35 R2: PoE1's character window, the list and a character's two halves; GGG's body is relayed verbatim. */
export type CharacterWindowKind = 'character-list' | 'character-items' | 'character-passives';

/** Every kind the single-request pipeline sends: the request kinds and the character window. */
export type SendKind = RequestKind | CharacterWindowKind;

const CHARACTER_WINDOW_KINDS = [
  'character-list',
  'character-items',
  'character-passives',
] as const satisfies readonly CharacterWindowKind[];

/** A request kind of S3's tables (the chooser, the sent counts); a character-window kind is not one. */
export const isRequestKind = (kind: SendKind): kind is RequestKind =>
  !CHARACTER_WINDOW_KINDS.some((k) => k === kind);

/** The two trade data lists of R26 (`GET /api/trade2/data/{name}`). */
export type TradeDataName = 'stats' | 'items';

/** The archive record's `outcome` (R20), also the `status()` counter key (R25). */
export type RecordOutcome =
  | 'ok'
  | 'trade-error'
  | 'http'
  | 'challenge'
  | 'shape'
  | 'timeout'
  | 'network'
  | 'aborted'
  | 'too-large';

/**
 * The exact JSON text of a search body (R5): one JSON object, no duplicate key, at most 1 048 576 UTF-8
 * bytes, `query.status.option` exactly `securable`. Only `validateSearchBody` vouches for it.
 */
// eslint-disable-next-line sonarjs/redundant-type-aliases -- S3 data names the body type, its brand belongs to packages/contracts (brands have one home there)
export type QueryBody = string;

/** The exact JSON text of an exchange body (R22), the same rules as `QueryBody`. */
// eslint-disable-next-line sonarjs/redundant-type-aliases -- S3 data names the body type, its brand belongs to packages/contracts (brands have one home there)
export type ExchangeBody = string;

/** S5's pointer to an archive line, declared here by shape (`packages/trade` may not import the store). */
export type ArchiveRef = {
  readonly file: string;
  readonly offset: number;
  readonly length: number;
};

/** S5's append failure, declared here by shape (`packages/trade` may not import the store). */
export type ArchiveFailure = {
  readonly kind: 'archive';
  readonly cause: 'io' | 'full' | 'timeout' | 'closed' | 'aborted' | 'too-large' | 'corrupt';
  readonly detail: string;
};

/** A request the client refused before it was handed to the transport (S3 data). */
export type Refused = {
  readonly kind: 'refused';
  readonly reason:
    'budget' | 'stopped' | 'not-securable' | 'invalid-input' | 'no-session' | 'archive-down';
  readonly retryAfterMs: number | null;
  readonly detail: string;
};

/** S2 R35: a refused credential is the no-session refusal (the user saves the session again), never budget. */
export const bankRefusalReason = (reason: RefusalReason): Refused['reason'] =>
  reason === 'identity-refused' ? 'no-session' : 'budget';

/** Every error a client call can return. */
export type ClientError = TradeError | Refused | TransportFailure;

/** S1's parsed answer for a request kind; with no argument, any of them. */
export type Parsed<K extends SendKind = SendKind> = K extends 'search'
  ? Trade2SearchAnswer
  : K extends 'fetch'
    ? Trade2FetchAnswer
    : K extends 'exchange'
      ? Trade2ExchangeAnswer
      : K extends 'leagues'
        ? Trade2LeaguesAnswer
        : K extends 'history'
          ? Trade2HistoryAnswer
          : K extends 'account'
            ? string
            : K extends 'stash'
              ? StashItemsAnswer
              : K extends CharacterWindowKind
                ? string
                : Trade2DataAnswer;

/** The fetch outcome (S3 data, R13 to R15). */
export type Trade2FetchOutcome = {
  /** In the order of the requested ids. */
  readonly listings: readonly Trade2Listing[];
  /** Asked, answered null or absent. */
  readonly missing: readonly ListingId[];
  /**
   * How many of `missing` GGG answered neither an entry nor a null for (S29 R4). Optional in the type only, for the
   * hand-built outcomes: the client always sets it, a reader that needs it treats an unset one as not answered.
   */
  readonly absent?: number;
  /** Ids of every chunk that did not answer 200 with no error (refused, failed, aborted, never sent). */
  readonly unasked: readonly ListingId[];
  /** Every chunk answered 200 with no error. */
  readonly complete: boolean;
  /** The first chunk error, by chunk index. */
  readonly error: ClientError | null;
  /** Dropped duplicate or unrequested entries, named by id. */
  readonly warnings: readonly string[];
  /** Per listing: its page record (`null` when that append failed) and its position in `result`. */
  readonly archived: readonly { readonly ref: ArchiveRef | null; readonly index: number }[];
};

/** The caller label and the cancel signal every call takes (R8, R16); alone, the input of `leagues` (R26). */
export type CallInput = {
  readonly priority: Priority;
  readonly origin: string;
  readonly signal: AbortSignal;
};

/** `leagues`'s input: `reread` skips the held answer for one read (S16 R38, amendment of 10.12.2026). */
export type LeaguesInput = CallInput & { readonly reread?: boolean };

/**
 * R16a (D-172a): aborts only an acquire still waiting at the bank, so the request is withdrawn unsent; once granted,
 * only `signal` cancels it.
 */
export type Withdrawable = {
  readonly acquireSignal?: AbortSignal;
  /** S21 R12: handed to the bank's acquire of the search and of each fetch chunk. */
  readonly onAdmitted?: (waitMs: number) => void;
  readonly onGranted?: () => void;
};

/** `search` input: the league and body are raw text, validated at the boundary (R7, R6). */
export type SearchInput = CallInput &
  Withdrawable & { readonly league: string; readonly body: string };

/** S12a R5, R6: an own-shop page, `after` being the inclusive price cursor of the boundary listing. */
export type OwnShopPage =
  | { readonly kind: 'first' }
  | { readonly kind: 'after'; readonly currency: CurrencyId; readonly amount: number }
  | { readonly kind: 'tail' };

/** `ownShopSearch` input (S12a R4): the body is built from `account` and `page`, never handed in. */
export type OwnShopSearchInput = CallInput & {
  readonly league: string;
  readonly account: string;
  readonly page: OwnShopPage;
};

/** `fetch` input (R13): `parentId` is the search record id when the caller has it. */
export type FetchInput = CallInput &
  Withdrawable & {
    readonly league: string;
    readonly queryId: string;
    readonly ids: readonly string[];
    readonly parentId: string | null;
  };

/** `exchange` input (R22). */
export type ExchangeInput = CallInput & { readonly league: string; readonly body: string };

/** `tradeData` input (R26). */
export type TradeDataInput = CallInput & { readonly name: TradeDataName };

export type Trade2SearchResult = {
  readonly answer: Trade2SearchAnswer;
  readonly body: QueryBody;
  readonly archived: ArchiveRef | null;
  /** The search's archive record id: the `parentId` a later fetch passes (S3 data). */
  readonly recordId: string | null;
};

export type Trade2ExchangeResult = {
  readonly answer: Trade2ExchangeAnswer;
  readonly archived: ArchiveRef | null;
  readonly recordId: string | null;
};

/** R26: the answer held in memory, its age on the monotonic clock and the last failed read beside it. */
export type Trade2LeaguesResult = {
  readonly answer: Trade2LeaguesAnswer;
  readonly ageMs: number;
  readonly lastError: ClientError | null;
};

/** S22 R5: PoE1's leagues list held in memory, as `Trade2LeaguesResult` with PoE1's answer. */
export type Poe1LeaguesResult = {
  readonly answer: PoeLeaguesAnswer;
  readonly ageMs: number;
  readonly lastError: ClientError | null;
};

export type Trade2DataResult = {
  readonly answer: Trade2DataAnswer;
  readonly ageMs: number;
  readonly lastError: ClientError | null;
};

/** A call's result; on `Err` too it carries the archive ref of the request it sent, if any (S3 outputs). */
export type ClientResult<T> = Result<T, ClientError> & { readonly archived: ArchiveRef | null };
