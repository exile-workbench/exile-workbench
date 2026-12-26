// @layer unit. The child job's due rule (S10 R12, AC12) and its degraded seed (R18) over plain rows.
import { describe, expect, it } from 'vitest';
import { coveredUntil, firstWake, seedAgeMs } from './due.ts';

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const INTERVAL = 24 * HOUR;
const WARM_UP = 120_000;
const DEGRADED_AFTER = 72 * HOUR;

type Row = {
  readonly endedAt: number;
  readonly stoppedBy: 'owner' | 'timeout' | 'shutdown' | 'game' | null;
};

const wake = (rows: readonly Row[]): ReturnType<typeof firstWake> =>
  firstWake({
    coveredUntil: coveredUntil(rows),
    nowWallMs: NOW,
    intervalMs: INTERVAL,
    warmUpMs: WARM_UP,
  });

const catchUp = { ms: WARM_UP, trigger: 'catch-up' } as const;

describe('due', () => {
  it('rows none, changed 30 h ago, changed 2 h ago, shutdown then changed 30 h ago and shutdown then shutdown give warm-up catch-up, warm-up catch-up, 22 h schedule, warm-up catch-up and the interval from the newest shutdown row', () => {
    expect(wake([])).toEqual(catchUp);
    expect(wake([{ endedAt: NOW - 30 * HOUR, stoppedBy: null }])).toEqual(catchUp);
    expect(wake([{ endedAt: NOW - 2 * HOUR, stoppedBy: null }])).toEqual({
      ms: 22 * HOUR,
      trigger: 'schedule',
    });
    expect(
      wake([
        { endedAt: NOW - HOUR, stoppedBy: 'shutdown' },
        { endedAt: NOW - 30 * HOUR, stoppedBy: null },
      ]),
    ).toEqual(catchUp);
    const shutdowns: readonly Row[] = [
      { endedAt: NOW - 3 * HOUR, stoppedBy: 'shutdown' },
      { endedAt: NOW - 5 * HOUR, stoppedBy: 'shutdown' },
    ];
    expect(coveredUntil(shutdowns)).toBe(NOW - 3 * HOUR);
    expect(wake(shutdowns)).toEqual({ ms: 21 * HOUR, trigger: 'schedule' });
  });

  it('a game row never covers, a covered-until 3 h in the future clamps the wait at the interval and a wait below the warm-up is the warm-up', () => {
    expect(coveredUntil([{ endedAt: NOW - HOUR, stoppedBy: 'game' }])).toBeNull();
    expect(coveredUntil([{ endedAt: NOW - HOUR, stoppedBy: 'shutdown' }])).toBeNull();
    expect(
      coveredUntil([
        { endedAt: NOW - HOUR, stoppedBy: 'game' },
        { endedAt: NOW - 2 * HOUR, stoppedBy: 'game' },
      ]),
    ).toBeNull();
    expect(
      coveredUntil([
        { endedAt: NOW - HOUR, stoppedBy: 'shutdown' },
        { endedAt: NOW - 2 * HOUR, stoppedBy: 'game' },
      ]),
    ).toBeNull();
    expect(
      coveredUntil([
        { endedAt: NOW - HOUR, stoppedBy: 'game' },
        { endedAt: NOW - 2 * HOUR, stoppedBy: 'owner' },
      ]),
    ).toBe(NOW - 2 * HOUR);
    expect(
      coveredUntil([
        { endedAt: NOW - HOUR, stoppedBy: 'shutdown' },
        { endedAt: NOW - 2 * HOUR, stoppedBy: 'shutdown' },
        { endedAt: NOW - 3 * HOUR, stoppedBy: 'timeout' },
      ]),
    ).toBe(NOW - HOUR);
    expect(
      coveredUntil([
        { endedAt: NOW - HOUR, stoppedBy: 'shutdown' },
        { endedAt: NOW - 2 * HOUR, stoppedBy: 'game' },
        { endedAt: NOW - 3 * HOUR, stoppedBy: null },
      ]),
    ).toBeNull();
    expect(wake([{ endedAt: NOW + 3 * HOUR, stoppedBy: null }])).toEqual({
      ms: INTERVAL,
      trigger: 'schedule',
    });
    expect(wake([{ endedAt: NOW - INTERVAL + 1000, stoppedBy: 'timeout' }])).toEqual({
      ms: WARM_UP,
      trigger: 'schedule',
    });
    expect(wake([{ endedAt: NOW - INTERVAL, stoppedBy: null }])).toEqual(catchUp);
  });

  it('a changed row 80 h old seeds the age at the bound, one 5 h in the future seeds age 0 and none seeds null', () => {
    const seed = (changedEndedAt: number | null): number | null =>
      seedAgeMs({ changedEndedAt, nowWallMs: NOW, degradedAfterMs: DEGRADED_AFTER });
    expect(seed(NOW - 80 * HOUR)).toBe(DEGRADED_AFTER);
    expect(seed(NOW + 5 * HOUR)).toBe(0);
    expect(seed(null)).toBeNull();
    expect(seed(NOW - 10 * HOUR)).toBe(10 * HOUR);
  });
});
