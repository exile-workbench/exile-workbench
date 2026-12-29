// The bank's types, and the transport shapes the trade client imports from here.
import type { BankStatus, Family, Priority, Result } from '@exile-workbench/contracts';

// eslint-disable-next-line sonarjs/redundant-type-aliases -- a name for the identity id: the client and the daemon import it
export type TransportIdentityId = string;

export type TransportIdentity = {
  readonly id: TransportIdentityId;
  readonly account: string | null;
  readonly exit: 'direct' | 'proxied';
};

export type BankRequest = {
  readonly identity: TransportIdentityId;
  readonly family: Family;
  readonly priority: Priority;
  readonly origin: string;
};

/**
 * An own answer names its request's origin and priority, so it is paired with its grant by
 * what it carries, never by the order answers arrive in. An outside answer's origin travels beside it.
 */
export type ObserveInput = {
  readonly identity: TransportIdentityId;
  readonly family: Family;
  readonly status: number | null;
  readonly headers: Readonly<Record<string, string>>;
} & (
  | { readonly spender: 'own'; readonly origin: string; readonly priority: Priority }
  | { readonly spender: 'outside' }
);

export type ObserveResult = { readonly observed: boolean; readonly burned: number };

export type RefusalReason =
  | 'gated'
  | 'background-ceiling'
  | 'background-wait'
  | 'wait-bound'
  | 'evicted'
  | 'snapshot-unread'
  | 'background-off'
  | 'no-account'
  | 'identity-refused'
  | 'invalid-answers';

export type Grant =
  | { readonly kind: 'granted' }
  | { readonly kind: 'refused'; readonly retryAfterMs: number; readonly reason: RefusalReason }
  | { readonly kind: 'stopped' };

// The request a transport sends and its two outcomes.
export type TransportRequest = {
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly body: string | null;
};

export type TransportResponse = {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
  /**
   * ADR-0009: the secrets the transport put on the wire (cookie, bearer), `body` already scrubbed of them. Set
   * non-enumerable by `withSent`, so no spread, JSON or log line carries it; absent = none attached.
   */
  readonly sentSecrets?: readonly string[];
};

export type TransportFailure = {
  readonly kind: 'transport';
  /** `one-sender`: a plugin's transport was not ready and sent nothing; no other transport answers it. */
  readonly cause:
    'network' | 'timeout' | 'aborted' | 'too-large' | 'challenge' | 'http' | 'shape' | 'one-sender';
  readonly status: number | null;
  readonly detail: string;
  readonly retryAfterMs: number | null;
  /** The headers of an answer that has a status (a 3xx, a too-large body). */
  readonly headers?: Readonly<Record<string, string>>;
  /** The body bytes read before a too-large stop. */
  readonly bytesRead?: number;
};

export type TradeTransport = {
  readonly identity: TransportIdentity;
  /** The User-Agent it sends, for the archive record. Absent = it names none. */
  readonly userAgent?: string;
  /** Whether it can send now, for the status readers alone: no request is held back by it. Absent = always. */
  readonly ready?: () => boolean;
  /** An abort of `signal` names why in its `reason` (`SEND_ABORT`). */
  send: (
    req: TransportRequest,
    signal: AbortSignal,
  ) => Promise<Result<TransportResponse, TransportFailure>>;
};

/**
 * `onAdmitted` runs once, synchronously, when the request is admitted, with the wait admission projected
 * for it; `onGranted` once when it is granted. Neither runs for a refused, withdrawn or stopped request, and a throw
 * is caught and logged by the bank.
 */
export type AcquireHooks = {
  readonly onAdmitted?: (waitMs: number) => void;
  readonly onGranted?: () => void;
};

export type Bank = {
  acquire: (req: BankRequest, signal: AbortSignal, hooks?: AcquireHooks) => Promise<Grant>;
  observe: (o: ObserveInput) => ObserveResult;
  /** The first (default) identity's status. */
  status: () => BankStatus;
  /** An identity's status, null for an unknown one. */
  statusOf: (identity: TransportIdentityId) => BankStatus | null;
  /**
   * The projected wait in ms (the rule) of one request of that priority on that identity's limiter now, null
   * for an unknown identity, `history` with no account or a family no one declared. Changes no limiter.
   */
  estimate: (identity: TransportIdentityId, family: Family, priority: Priority) => number | null;
  stop: () => Promise<void>;
};

export type Cancel = () => void;

/** In-process time: ms on a clock that never steps, and the only timer source. */
export type MonotonicClock = {
  now: () => number;
  setTimer: (ms: number, fn: () => void) => Cancel;
};

/** Epoch ms, read only to save and restore. */
export type WallClock = { now: () => number };

export type BankLog = {
  info: (fields: Readonly<Record<string, unknown>>) => void;
  warn: (fields: Readonly<Record<string, unknown>>) => void;
};

/** One saved row: ids are identity ids, except `history`, keyed by account. */
export type RowKey = {
  readonly kind: 'snapshot' | 'history' | 'incidents' | 'rejected';
  readonly id: string;
};

/** The rows read at start, `null` = absent: snapshots and incidents by identity id, histories by account. */
export type RawRows = {
  readonly snapshots: Readonly<Record<string, string | null>>;
  readonly histories: Readonly<Record<string, string | null>>;
  readonly incidents: Readonly<Record<string, string | null>>;
};
