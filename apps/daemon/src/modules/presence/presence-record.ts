// The one presence record of the daemon (S1 R21): the last accepted report with its receipt on both clocks.
import type { GamePresenceReport, Status } from '@exile-workbench/contracts';
import type { Clock } from '../../adapters/clock.ts';

/** A report older than this on the monotonic clock is unknown (3 x the overlay's 60000 ms republish). */
const PRESENCE_STALE_MS = 180_000;
/** A lower atMs is a late POST only within this window of the last receipt. */
const OUT_OF_ORDER_WINDOW_MS = 60_000;

export type PresenceRecord = {
  /** False when the report was dropped as an older POST arriving late. */
  readonly accept: (report: GamePresenceReport) => boolean;
  readonly read: () => Status['game'];
};

type Accepted = {
  readonly report: GamePresenceReport;
  readonly monoMs: number;
  readonly wallMs: number;
};

export const createPresenceRecord = ({ clock }: { readonly clock: Clock }): PresenceRecord => {
  let last: Accepted | null = null;
  return {
    accept: (report) => {
      const monoMs = clock.monoMs();
      // Past the window a lower atMs means the reporter's clock moved back or it restarted.
      if (
        last !== null &&
        report.atMs < last.report.atMs &&
        monoMs - last.monoMs < OUT_OF_ORDER_WINDOW_MS
      ) {
        return false;
      }
      last = { report, monoMs, wallMs: clock.nowMs() };
      return true;
    },
    read: () => {
      if (last === null || clock.monoMs() - last.monoMs > PRESENCE_STALE_MS) {
        return { running: null, reportedAtMs: null };
      }
      const { report, wallMs } = last;
      return report.game === undefined
        ? { running: report.running, reportedAtMs: wallMs }
        : { running: report.running, reportedAtMs: wallMs, game: report.game };
    },
  };
};
