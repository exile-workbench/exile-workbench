// The child job's due rule (S10 R12) and its degraded seed (S10 R18): pure functions over plain run rows, no clock.

import { clamp } from '@exile-workbench/contracts';

const COVERING_ROWS = 2;

const covers = (stoppedBy: 'owner' | 'timeout' | 'shutdown' | 'game' | null): boolean =>
  stoppedBy !== 'shutdown' && stoppedBy !== 'game';

/** R12: the newest 2 rows, newest first. A row neither `shutdown` nor `game` covers, two `shutdown` rows cover by the newest one. */
export const coveredUntil = (
  rows: readonly {
    readonly endedAt: number;
    readonly stoppedBy: 'owner' | 'timeout' | 'shutdown' | 'game' | null;
  }[],
): number | null => {
  const newest = rows.slice(0, COVERING_ROWS);
  const covering = newest.find((row) => covers(row.stoppedBy));
  if (covering !== undefined) {
    return covering.endedAt;
  }
  const [first, second] = newest;
  if (first?.stoppedBy === 'shutdown' && second?.stoppedBy === 'shutdown') {
    return first.endedAt;
  }
  return null;
};

/** R12: a due or uncovered job catches up after the warm-up, else it waits the rest of the interval, clamped to [warm-up, interval]. */
export const firstWake = (input: {
  readonly coveredUntil: number | null;
  readonly nowWallMs: number;
  readonly intervalMs: number;
  readonly warmUpMs: number;
}): { readonly ms: number; readonly trigger: 'catch-up' | 'schedule' } => {
  const { coveredUntil: covered, nowWallMs, intervalMs, warmUpMs } = input;
  if (covered === null || covered + intervalMs <= nowWallMs) {
    return { ms: warmUpMs, trigger: 'catch-up' };
  }
  return { ms: clamp(covered + intervalMs - nowWallMs, warmUpMs, intervalMs), trigger: 'schedule' };
};

/** R18: the age of the newest `changed` run on the wall clock, clamped to [0, degradedAfterMs], null without a row. */
export const seedAgeMs = (input: {
  readonly changedEndedAt: number | null;
  readonly nowWallMs: number;
  readonly degradedAfterMs: number;
}): number | null => {
  const { changedEndedAt, nowWallMs, degradedAfterMs } = input;
  if (changedEndedAt === null) {
    return null;
  }
  return clamp(nowWallMs - changedEndedAt, 0, degradedAfterMs);
};
