// The archive append of one record, bounded (S3 R20, R21).
import type { Result } from '@exile-workbench/contracts';
import type { MonotonicClock } from '../bank/types.ts';
import type { TradeArchiveRecord } from './record.ts';
import { errorName } from './send-timed.ts';
import { APPEND_TIMEOUT_MS } from './state.ts';
import type { ArchiveFailure, ArchiveRef } from './types.ts';

export type AppendTradeRecord = (
  r: TradeArchiveRecord,
  signal: AbortSignal,
) => Promise<Result<ArchiveRef, ArchiveFailure>>;

/** R20, R21: the append, counted failed when it has not finished in 5 000 ms. */
export const appendTimed = async (
  append: AppendTradeRecord,
  clock: Pick<MonotonicClock, 'setTimer'>,
  record: TradeArchiveRecord,
): Promise<Result<ArchiveRef, ArchiveFailure>> => {
  const controller = new AbortController();
  type Appended = Result<ArchiveRef, ArchiveFailure>;
  return new Promise<Appended>((resolve) => {
    const cancelTimer = clock.setTimer(APPEND_TIMEOUT_MS, () => {
      controller.abort();
      resolve({
        ok: false,
        error: {
          kind: 'archive',
          cause: 'timeout',
          detail: `append not finished in ${String(APPEND_TIMEOUT_MS)} ms`,
        },
      });
    });
    const settle = (appended: Appended): void => {
      cancelTimer();
      resolve(appended);
    };
    append(record, controller.signal).then(settle, (error: unknown) => {
      settle({ ok: false, error: { kind: 'archive', cause: 'io', detail: errorName(error) } });
    });
  });
};
