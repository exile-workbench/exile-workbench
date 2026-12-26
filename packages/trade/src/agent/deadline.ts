// S34 R7, S35 R10: a door's run bounded on the monotonic clock from the request's arrival; at the deadline its signal aborts and the answer is the deadline row.
import type { MonotonicClock } from '../bank/types.ts';
import { SEND_ABORT } from '../client/send-timed.ts';
import type { AgentFailure } from './refusal.ts';

/** Below the old PoB client's own timeouts (90 s, 600 s for price: D-S34-3), so it always gets a typed answer. */
export const AGENT_DEADLINE_MS: {
  readonly search: 85000;
  readonly characters: 85000;
  readonly price: 590000;
  readonly other: 10000;
} = Object.freeze({ search: 85000, characters: 85000, price: 590000, other: 10000 });

export type DeadlineOutcome = {
  readonly ok: false;
  readonly failure: Extract<AgentFailure, { kind: 'deadline' }>;
};

export type DeadlineRun<T> = {
  readonly monotonic: MonotonicClock['now'];
  readonly setTimer: MonotonicClock['setTimer'];
  readonly ms: number;
  readonly path: string;
  /** The request's arrival on the monotonic clock; absent = now. */
  readonly arrivedAt?: number;
  readonly caller: AbortSignal;
  readonly run: (signal: AbortSignal) => Promise<T>;
  /** Asked once at the deadline: an answer the door can still give (R7's partial after a sent search), else null. */
  readonly atDeadline?: () => T | null;
};

/**
 * One signal for the run: the caller's (a hang-up reads `withdrawn`, a daemon stop `stopped`, as `sendTimed`) and the
 * timer's (`timeout`). At the deadline the answer is decided there and then; a run settling later is not awaited.
 */
export const withDeadline = async <T>(o: DeadlineRun<T>): Promise<T | DeadlineOutcome> => {
  const controller = new AbortController();
  const onCaller = (): void => {
    controller.abort(
      o.caller.reason === SEND_ABORT.stopped ? SEND_ABORT.stopped : SEND_ABORT.withdrawn,
    );
  };
  if (o.caller.aborted) {
    onCaller();
  } else {
    o.caller.addEventListener('abort', onCaller, { once: true });
  }
  const left = o.ms - (o.monotonic() - (o.arrivedAt ?? o.monotonic()));
  const finished: Promise<T> = o.run(controller.signal);
  const deadline = new Promise<T | DeadlineOutcome>((resolve) => {
    const cancel = o.setTimer(left, () => {
      controller.abort(SEND_ABORT.timeout);
      resolve(
        o.atDeadline?.() ?? {
          ok: false,
          failure: { kind: 'deadline', path: o.path, seconds: Math.round(o.ms / 1000) },
        },
      );
    });
    finished.then(cancel, cancel);
  });
  try {
    return await Promise.race([finished, deadline]);
  } finally {
    o.caller.removeEventListener('abort', onCaller);
  }
};
