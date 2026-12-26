// The bank's binding names (S2 spec `data`) and the S3 transport shapes S3 imports from here (S2 lands first).
import type { BankStatus, Family, Priority, Result } from '@exile-workbench/contracts';

// eslint-disable-next-line sonarjs/redundant-type-aliases -- S2 data names the identity id type, S3 and the daemon module import it by name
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
 * An own answer names its request's origin and priority (R35, R36 key by them), so it is paired with its grant by
 * what it carries, never by the order answers arrive in. An outside answer's origin travels beside it (X16).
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

// S3 spec `data`: the request a transport sends and its two outcomes.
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
  /** `one-sender`: a plugin's transport was not ready and sent nothing (S27 R17); no other transport answers it. */
  readonly cause:
    'network' | 'timeout' | 'aborted' | 'too-large' | 'challenge' | 'http' | 'shape' | 'one-sender';
  readonly status: number | null;
  readonly detail: string;
  readonly retryAfterMs: number | null;
  /** S3 R9, R19: the headers of an answer that has a status (a 3xx, a too-large body). */
  readonly headers?: Readonly<Record<string, string>>;
  /** S3 R19: the body bytes read before a too-large stop. */
  readonly bytesRead?: number;
};

export type TradeTransport = {
  readonly identity: TransportIdentity;
  /** The User-Agent it sends (S27 R17), for the archive record. Absent = it names none. */
  readonly userAgent?: string;
  /** An abort of `signal` names why in its `reason` (S27 R17a, `SEND_ABORT`). */
  send: (
    req: TransportRequest,
    signal: AbortSignal,
  ) => Promise<Result<TransportResponse, TransportFailure>>;
};

/**
 * S21 R12: `onAdmitted` runs once, synchronously, when the request is admitted, with the wait admission projected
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
  /** S27 R11: an identity's status, null for an unknown one. */
  statusOf: (identity: TransportIdentityId) => BankStatus | null;
  /**
   * S27 R11: the projected wait in ms (R18's rule) of one request of that priority on that identity's limiter now, null
   * for an unknown identity, `history` with no account or a family no one declared (S48 R23). Changes no limiter.
   */
  estimate: (identity: TransportIdentityId, family: Family, priority: Priority) => number | null;
  stop: () => Promise<void>;
};

export type Cancel = () => void;

/** In-process time (R33): ms on a clock that never steps, and the only timer source. */
export type MonotonicClock = {
  now: () => number;
  setTimer: (ms: number, fn: () => void) => Cancel;
};

/** Epoch ms, read only to save and restore (R33). */
export type WallClock = { now: () => number };

export type BankLog = {
  info: (fields: Readonly<Record<string, unknown>>) => void;
  warn: (fields: Readonly<Record<string, unknown>>) => void;
};

/** One saved row (R9, R23): ids are identity ids, except `history`, keyed by account. */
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
