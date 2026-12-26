// One bounded hand-over of a request to a transport (S3 R17, R18): raced against its timer and the caller's abort. The client's send and a local module's exit probe (S27 R11a).
import type { Result } from '@exile-workbench/contracts';
import type {
  MonotonicClock,
  TradeTransport,
  TransportFailure,
  TransportRequest,
  TransportResponse,
} from '../bank/types.ts';

export type Sent = Result<TransportResponse, TransportFailure>;

const abortReason = (name: string, message: string): Error => {
  const reason = new Error(message);
  reason.name = name;
  return reason;
};

/**
 * S27 R17a: why the signal a transport holds was aborted (`signal.reason`). A local module with no runtime import
 * compares `signal.reason.name`. The daemon's stops abort their own signals with `stopped`; any other reason of the
 * caller reads as `withdrawn`. The container is frozen, the errors are not: a fetch and a log serializer write on them.
 */
export const SEND_ABORT: {
  readonly withdrawn: Error;
  readonly timeout: Error;
  readonly stopped: Error;
} = Object.freeze({
  withdrawn: abortReason('SendWithdrawn', 'the caller withdrew the request'),
  timeout: abortReason('SendTimeout', 'no answer within the timeout'),
  stopped: abortReason('SendStopped', 'the daemon is stopping'),
});

export const transportFailure = (
  cause: TransportFailure['cause'],
  detail: string,
): TransportFailure => ({
  kind: 'transport',
  cause,
  status: null,
  detail,
  retryAfterMs: null,
});

/** The error's name only: a transport error may echo a header value. */
export const errorName = (error: unknown): string =>
  error instanceof Error ? error.name : 'unknown';

export type TimedSend = {
  readonly transport: Pick<TradeTransport, 'send'>;
  readonly clock: Pick<MonotonicClock, 'setTimer'>;
  readonly timeoutMs: number;
};

/** Never rejects: a transport that throws is a network failure naming the error's class only. */
export const sendTimed = async (
  { transport, clock, timeoutMs }: TimedSend,
  request: TransportRequest,
  signal: AbortSignal,
): Promise<Sent> => {
  const controller = new AbortController();
  return new Promise<Sent>((resolve) => {
    const settle = (sent: Sent): void => {
      cancelTimer();
      signal.removeEventListener('abort', onAbort);
      resolve(sent);
    };
    const onAbort = (): void => {
      const stopped = signal.reason === SEND_ABORT.stopped;
      controller.abort(stopped ? SEND_ABORT.stopped : SEND_ABORT.withdrawn);
      settle({ ok: false, error: transportFailure('aborted', 'aborted in flight') });
    };
    const cancelTimer = clock.setTimer(timeoutMs, () => {
      controller.abort(SEND_ABORT.timeout);
      settle({
        ok: false,
        error: transportFailure('timeout', `no answer in ${String(timeoutMs)} ms`),
      });
    });
    signal.addEventListener('abort', onAbort, { once: true });
    const send = async (): Promise<Sent> => transport.send(request, controller.signal);
    send().then(settle, (error: unknown) => {
      settle({ ok: false, error: transportFailure('network', errorName(error)) });
    });
  });
};
