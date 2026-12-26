// The client's in-memory state (R21, R25): the archive-degraded flag with its recovery, the counters
// and the session verdict that `status()` reads without any I/O.
import type { Priority, TradeError } from '@exile-workbench/contracts';
import type { MonotonicClock } from '../bank/types.ts';
import {
  isRequestKind,
  type RecordOutcome,
  type Refused,
  type RequestKind,
  type SendKind,
} from './types.ts';

/** An append not finished this long after it started counts as failed (R21, timer table). */
export const APPEND_TIMEOUT_MS = 5000;
/** While degraded, the writable check runs at most once per this interval (R21, timer table). */
export const WRITABLE_CHECK_INTERVAL_MS = 60_000;

/** S5's writable check (spec `inputs`). */
export type ArchiveWritable = (signal: AbortSignal) => Promise<boolean>;

type SessionVerdict = 'unknown' | 'ok' | 'refused';

export type ClientStatus = {
  readonly archiveDegraded: boolean;
  readonly session: SessionVerdict;
  readonly sent: Readonly<Record<RequestKind, number>>;
  readonly outcomes: Readonly<Record<RecordOutcome, number>>;
};

export type ClientState = {
  /** S35 R2: a character-window call is counted by the character allowance, not here. */
  noteSent: (kind: SendKind) => void;
  noteOutcome: (
    outcome: RecordOutcome,
    tradeErrorClass: TradeError['class'] | null,
    status: number | null,
  ) => void;
  /** `null` = the call may go. A click is never refused for the archive. */
  archiveGate: (priority: Priority, signal?: AbortSignal) => Promise<Refused | null>;
  noteAppend: (r: { readonly ok: boolean }) => void;
  status: () => ClientStatus;
  /** A new cookie was saved: the session verdict is `unknown` again until the next answer (R25). */
  sessionSaved: () => void;
};

const zeroSent = (): Record<RequestKind, number> => ({
  search: 0,
  fetch: 0,
  exchange: 0,
  leagues: 0,
  'trade-data': 0,
  history: 0,
  account: 0,
  stash: 0,
});

const zeroOutcomes = (): Record<RecordOutcome, number> => ({
  ok: 0,
  'trade-error': 0,
  http: 0,
  challenge: 0,
  shape: 0,
  timeout: 0,
  network: 0,
  aborted: 0,
  'too-large': 0,
});

/** One writable check under its own signal: the last waiter to leave cancels it. */
type SharedCheck = {
  readonly answer: Promise<boolean>;
  readonly join: () => void;
  readonly leave: () => void;
};

const newSharedCheck = (archiveWritable: ArchiveWritable, done: () => void): SharedCheck => {
  const controller = new AbortController();
  let waiters = 0;
  return {
    answer: archiveWritable(controller.signal)
      .then(
        (writable) => writable,
        () => false,
      )
      .finally(done),
    join: () => {
      waiters += 1;
    },
    leave: () => {
      waiters -= 1;
      if (waiters === 0) {
        controller.abort();
      }
    },
  };
};

/** The shared answer, or `'left'` when the caller's own signal aborts first. */
const awaitCheck = async (
  check: SharedCheck,
  signal: AbortSignal | undefined,
): Promise<boolean | 'left'> => {
  check.join();
  if (signal === undefined) {
    return check.answer;
  }
  return new Promise((resolve) => {
    const onAbort = (): void => {
      check.leave();
      resolve('left');
    };
    signal.addEventListener('abort', onAbort, { once: true });
    const settle = (answer: Promise<boolean>): void => {
      signal.removeEventListener('abort', onAbort);
      resolve(answer);
    };
    // `answer` never rejects (a failed check reads false), so the second handler only satisfies the type.
    check.answer.then(
      () => {
        settle(check.answer);
      },
      () => {
        settle(Promise.resolve(false));
      },
    );
  });
};

type ArchiveFlag = Pick<ClientState, 'archiveGate' | 'noteAppend'> & {
  degraded: () => boolean;
};

const createArchiveFlag = (
  clock: MonotonicClock,
  archiveWritable: ArchiveWritable,
): ArchiveFlag => {
  let degraded = false;
  // The interval starts when the flag is set, so the first gated call after a failure is refused.
  let lastCheckAt = 0;
  let checking: SharedCheck | null = null;

  const refuse = (): Refused => ({
    kind: 'refused',
    reason: 'archive-down',
    retryAfterMs: Math.max(0, lastCheckAt + WRITABLE_CHECK_INTERVAL_MS - clock.now()),
    detail: 'the trade archive is not writable',
  });

  // One check at a time: concurrent gated calls share its answer. A rejected check reads as not writable.
  const sharedCheck = (): SharedCheck => {
    if (checking !== null) {
      return checking;
    }
    lastCheckAt = clock.now();
    const started = newSharedCheck(archiveWritable, () => {
      if (checking === started) {
        checking = null;
      }
    });
    checking = started;
    return started;
  };

  return {
    degraded: () => degraded,
    archiveGate: async (priority, signal) => {
      if (!degraded || priority === 'click') {
        return null;
      }
      const due = checking !== null || clock.now() - lastCheckAt >= WRITABLE_CHECK_INTERVAL_MS;
      if (!due) {
        return refuse();
      }
      const writable = await awaitCheck(sharedCheck(), signal);
      if (writable === 'left') {
        // The caller aborted: its own abort check refuses the call (R16), never the archive.
        return null;
      }
      if (writable) {
        degraded = false;
        return null;
      }
      return refuse();
    },
    noteAppend: ({ ok }) => {
      if (ok) {
        degraded = false;
      } else if (!degraded) {
        degraded = true;
        lastCheckAt = clock.now();
      }
    },
  };
};

export const createClientState = (deps: {
  readonly clock: MonotonicClock;
  readonly archiveWritable: ArchiveWritable;
}): ClientState => {
  const sent = zeroSent();
  const outcomes = zeroOutcomes();
  const flag = createArchiveFlag(deps.clock, deps.archiveWritable);
  let session: SessionVerdict = 'unknown';

  return {
    noteSent: (kind) => {
      if (isRequestKind(kind)) {
        sent[kind] += 1;
      }
    },
    noteOutcome: (outcome, tradeErrorClass, status) => {
      outcomes[outcome] += 1;
      if (tradeErrorClass === 'session') {
        session = 'refused';
      } else if (status === 200) {
        session = 'ok';
      }
    },
    archiveGate: flag.archiveGate,
    noteAppend: flag.noteAppend,
    sessionSaved: () => {
      session = 'unknown';
    },
    status: () => ({
      archiveDegraded: flag.degraded(),
      session,
      sent: { ...sent },
      outcomes: { ...outcomes },
    }),
  };
};
