// Test doubles for the client pipeline (Tasks 7 to 11): a scripted bank, a scripted transport, an
// in-memory archive and a session value. No clock here: tests use `src/testing/fake-clock.ts`.
import type { Result } from '@exile-workbench/contracts';
import type {
  BankRequest,
  Grant,
  ObserveInput,
  TradeTransport,
  TransportFailure,
  TransportIdentity,
  TransportRequest,
  TransportResponse,
} from '../bank/types.ts';
import type { SessionSource } from '../session/types.ts';
import type { TradeArchiveRecord } from './record.ts';
import type { ArchiveFailure, ArchiveRef } from './types.ts';

const TEST_IDENTITY: TransportIdentity = {
  id: 'own-test',
  account: null,
  exit: 'direct',
} as const;

export type FakeBank = {
  readonly acquire: (req: BankRequest, signal: AbortSignal) => Promise<Grant>;
  readonly observe: (o: ObserveInput) => void;
  /** Every acquire, in call order. */
  readonly requests: BankRequest[];
  readonly observed: ObserveInput[];
};

/** Answers each acquire from `grant` (default: granted at once). */
export const createFakeBank = (
  grant: (req: BankRequest, signal: AbortSignal) => Promise<Grant> = async () =>
    Promise.resolve({ kind: 'granted' }),
): FakeBank => {
  const requests: BankRequest[] = [];
  const observed: ObserveInput[] = [];
  return {
    acquire: async (req, signal) => {
      requests.push(req);
      return grant(req, signal);
    },
    observe: (o) => {
      observed.push(o);
    },
    requests,
    observed,
  };
};

export type TransportScript = (
  req: TransportRequest,
  signal: AbortSignal,
) => Promise<Result<TransportResponse, TransportFailure>>;

export type FakeTransport = TradeTransport & { readonly calls: TransportRequest[] };

/** Answers each send from `script`; the identity is `TEST_IDENTITY` unless given. */
export const createFakeTransport = (
  script: TransportScript,
  identity: TransportIdentity = TEST_IDENTITY,
): FakeTransport => {
  const calls: TransportRequest[] = [];
  return {
    identity,
    send: async (req, signal) => {
      calls.push(req);
      return script(req, signal);
    },
    calls,
  };
};

/** A transport answer that never comes, unless the signal aborts it. */
export const silentAnswer: TransportScript = async (_req, signal) =>
  new Promise((resolve) => {
    signal.addEventListener('abort', () => {
      resolve({
        ok: false,
        error: {
          kind: 'transport',
          cause: 'aborted',
          status: null,
          detail: 'aborted',
          retryAfterMs: null,
        },
      });
    });
  });

export type ArchiveMode = 'ok' | 'fail' | 'hang';

export type MemoryArchive = {
  readonly append: (
    r: TradeArchiveRecord,
    signal: AbortSignal,
  ) => Promise<Result<ArchiveRef, ArchiveFailure>>;
  /** The records appended (only those that succeeded). */
  readonly records: TradeArchiveRecord[];
  /** Every append asked, whatever its mode. */
  readonly attempts: TradeArchiveRecord[];
  setMode: (mode: ArchiveMode) => void;
};

/** `ok` stores the record, `fail` answers an `io` failure, `hang` never answers. */
export const createMemoryArchive = (initial: ArchiveMode = 'ok'): MemoryArchive => {
  let mode = initial;
  const records: TradeArchiveRecord[] = [];
  const attempts: TradeArchiveRecord[] = [];
  return {
    append: async (r) => {
      attempts.push(r);
      if (mode === 'hang') {
        return new Promise<never>(() => undefined);
      }
      if (mode === 'fail') {
        return { ok: false, error: { kind: 'archive', cause: 'io', detail: 'fake failure' } };
      }
      records.push(r);
      return {
        ok: true,
        value: { file: 'trade-test.jsonl', offset: records.length - 1, length: 1 },
      };
    },
    records,
    attempts,
    setMode: (next) => {
      mode = next;
    },
  };
};

/** A session source answering `value`, or `missing` for `null`. */
export const fakeSession =
  (value: string | null): SessionSource =>
  async () =>
    Promise.resolve(value === null ? { ok: false, error: 'missing' } : { ok: true, value });
