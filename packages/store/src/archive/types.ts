// Archive shapes (S5 data, R8, R10): the pointer a row holds, the append failure, the generic answer line, the read error, and S3's trade record as the store reads it.
import type { Game, LeagueId, Priority, QueryId } from '@exile-workbench/contracts';

/** A line of `archive/<game>/<stream>/<YYYY-MM-DD>.jsonl`: `offset` is its first byte, `length` its JSON text's UTF-8 bytes without the LF. */
export type ArchiveRef = {
  readonly file: string;
  readonly offset: number;
  readonly length: number;
};

export type ArchiveFailure = {
  readonly kind: 'archive';
  readonly cause: 'io' | 'full' | 'timeout' | 'closed' | 'aborted' | 'too-large' | 'corrupt';
  readonly detail: string;
};

/** A generic HTTP answer line (stream `ninja`), beside S3's TradeArchiveRecord. */
export type ArchiveAnswer = {
  readonly v: 1;
  readonly id: string;
  readonly ts: number;
  readonly durationMs: number;
  readonly game: Game;
  readonly origin: string;
  readonly method: 'GET' | 'POST';
  readonly url: string;
  readonly status: number | null;
  /** Allow-listed by the caller, never set-cookie. */
  readonly responseHeaders: Readonly<Record<string, string>>;
  readonly body: string | null;
  readonly bodyBase64: string | null;
  readonly bodyBytes: number;
  readonly outcome: string;
};

/** StoreError narrowed to what `archive.read(ref)` answers. */
export type ArchiveReadError = {
  readonly code: 'archive.unreadable' | 'archive.missing' | 'store.read';
  readonly detail: string;
};

/** Opaque transport identity (S3), never an account name or cookie. The S3 plan moves it to contracts. */
// eslint-disable-next-line sonarjs/redundant-type-aliases -- S3 data names the identity type, the S3 plan gives it its contracts home
type TransportIdentityId = string;

/** Header names as sent (S3 R2), lower-cased: keyed by a literal union, not camelCase members. */
type TradeRequestHeaders = Readonly<Record<'accept' | 'user-agent', string>> &
  Readonly<Partial<Record<'content-type', string>>>;

/** S3 `data`: one per request handed to the transport. The store declares the content it reads, the S3 plan moves it to contracts. */
export type TradeArchiveRecord = {
  readonly v: 1;
  readonly id: string;
  readonly ts: number;
  readonly durationMs: number;
  readonly game: Game;
  readonly kind:
    | 'search'
    | 'fetch'
    | 'exchange'
    | 'leagues'
    | 'trade-data'
    | 'history'
    | 'account'
    | 'stash'
    | 'character-list'
    | 'character-items'
    | 'character-passives';
  readonly identity: TransportIdentityId;
  readonly priority: Priority;
  readonly origin: string;
  readonly league: LeagueId | null;
  readonly queryId: QueryId | null;
  readonly parentId: string | null;
  readonly chunk: { readonly index: number; readonly of: number } | null;
  readonly method: 'GET' | 'POST';
  readonly url: string;
  readonly requestHeaders: TradeRequestHeaders;
  readonly requestBody: string | null;
  readonly status: number | null;
  readonly responseHeaders: Readonly<Record<string, string>>;
  readonly body: string | null;
  readonly bodyBase64: string | null;
  readonly bodyBytes: number;
  readonly outcome:
    | 'ok'
    | 'trade-error'
    | 'http'
    | 'challenge'
    | 'shape'
    | 'timeout'
    | 'network'
    | 'aborted'
    | 'too-large';
};
