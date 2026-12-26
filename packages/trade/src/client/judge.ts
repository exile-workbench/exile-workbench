// What one sent request came to (S3 R10, R20): its result, the archive's outcome and what the record keeps of the answer. Pure.
import type { Result } from '@exile-workbench/contracts';
import type { TransportResponse } from '../bank/types.ts';
import type { ClassifiedAs } from './classify.ts';
import type { RecordAnswer } from './record.ts';
import type { Sent } from './send-timed.ts';
import type { ClientError, RecordOutcome } from './types.ts';

export type Judged<A> = {
  readonly result: Result<A, ClientError>;
  readonly outcome: RecordOutcome;
  readonly answer: RecordAnswer;
  /** ADR-0009: what the transport put on the wire, scrubbed from the record's path and body. */
  readonly sent: readonly string[];
};

/** R10 via the classifier, or the transport failure's own cause as the outcome. */
export const judge = <A>(
  classifyAnswer: (r: TransportResponse) => ClassifiedAs<A>,
  sent: Sent,
): Judged<A> => {
  if (sent.ok) {
    const classified = classifyAnswer(sent.value);
    return {
      result: classified.result,
      outcome: classified.outcome,
      answer: { read: 'body', ...sent.value },
      sent: sent.value.sentSecrets ?? [],
    };
  }
  const failure = sent.error;
  // A one-sender failure never reaches here (it is returned before judging).
  const outcome = failure.cause === 'one-sender' ? 'network' : failure.cause;
  return {
    result: { ok: false, error: failure },
    outcome,
    answer: {
      read: 'none',
      status: failure.status,
      headers: failure.headers ?? {},
      bytesRead: failure.bytesRead ?? 0,
    },
    sent: [],
  };
};
