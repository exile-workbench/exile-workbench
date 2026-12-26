// @layer unit. S29 R16, AC14: which snapshots lose their items: the 7-day boundary, the day's last complete walk, the newest complete one, DST days.
import { LeagueIdSchema } from '@exile-workbench/contracts';
import type { HeldSnapshot } from '@exile-workbench/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expiredIds } from './retention-rule.ts';

const DAY_MS = 86_400_000;
const LEAGUE = LeagueIdSchema.parse('Mercenaries');
const OTHER = LeagueIdSchema.parse('Standard');

// One zone with summer time: Date's local getters follow it from here on.
beforeEach(() => {
  vi.stubEnv('TZ', 'Europe/Helsinki');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const at = (id: number, takenAtMs: number, over: Partial<HeldSnapshot> = {}): HeldSnapshot => ({
  id,
  league: LEAGUE,
  takenAtMs,
  complete: true,
  pruning: false,
  ...over,
});

const partial = { complete: false } as const;

/** Local wall time in Helsinki. */
const local = (day: number, hour: number, minute = 0): number =>
  new Date(2026, 10, day, hour, minute).getTime();

const NOW = local(30, 12);

describe('stash retention', () => {
  it('keeps every snapshot of the last 7 days to the millisecond, the incomplete ones too', () => {
    const edge = NOW - 7 * DAY_MS;
    const held = [
      at(1, edge - 1),
      at(2, edge),
      at(3, edge + 1),
      at(4, edge - 1, partial),
      at(5, edge, partial),
      at(6, NOW),
    ];
    expect(expiredIds(held, NOW)).toEqual([1, 4]);
  });

  it('keeps the last complete snapshot of each older day, a later incomplete one never in its place', () => {
    const held = [
      at(1, local(10, 0, 5)),
      at(2, local(10, 13)),
      at(3, local(10, 23, 50)),
      at(4, local(10, 23, 59), partial),
      at(5, local(11, 0, 0)),
    ];
    expect(expiredIds(held, NOW)).toEqual([1, 2, 4]);
  });

  it('keeps nothing of an older day with no complete snapshot', () => {
    const held = [at(1, local(10, 9), partial), at(2, local(10, 21), partial), at(3, local(11, 9))];
    expect(expiredIds(held, NOW)).toEqual([1, 2]);
  });

  it('a day part older than 7 days keeps its last one even while that one is younger', () => {
    const held = [at(1, local(23, 11)), at(2, local(23, 11, 59)), at(3, local(23, 18))];
    expect(expiredIds(held, NOW)).toEqual([1, 2]);
  });

  it('two complete snapshots of one instant keep the later id', () => {
    const held = [at(2, local(10, 9)), at(1, local(10, 9))];
    expect(expiredIds(held, NOW)).toEqual([1]);
  });

  it('the newest complete snapshot is never pruned, however old, per league', () => {
    const held = [
      at(1, local(1, 9)),
      at(2, local(1, 10)),
      at(3, local(1, 9), { league: OTHER }),
      at(4, local(2, 9), partial),
    ];
    expect(expiredIds(held, NOW + 400 * DAY_MS)).toEqual([1, 4]);
  });

  it('a snapshot already marked is finished whatever its age, and never holds a day', () => {
    const held = [at(1, local(10, 9)), at(2, local(10, 21), { pruning: true })];
    expect(expiredIds(held, NOW)).toEqual([2]);
  });

  it('a day of 23 hours (28.03.2027) and one of 25 (31.10.2027) end at their local midnight', () => {
    const spring = [
      at(1, Date.UTC(2027, 2, 27, 21, 59)),
      at(2, Date.UTC(2027, 2, 27, 22, 0)),
      at(3, Date.UTC(2027, 2, 28, 20, 59)),
      at(4, Date.UTC(2027, 2, 28, 21, 0)),
    ];
    // 27.03 23:59 | 28.03 00:00 and 23:59 | 29.03 00:00.
    expect(expiredIds(spring, Date.UTC(2027, 3, 20))).toEqual([2]);
    const autumn = [
      at(1, Date.UTC(2027, 9, 30, 20, 59)),
      at(2, Date.UTC(2027, 9, 30, 21, 0)),
      at(3, Date.UTC(2027, 9, 31, 21, 59)),
      at(4, Date.UTC(2027, 9, 31, 22, 0)),
    ];
    // 30.10 23:59 | 31.10 00:00 and 23:59 | 01.11 00:00.
    expect(expiredIds(autumn, Date.UTC(2027, 10, 20))).toEqual([2]);
  });

  it('a clock moved backwards expires nothing it kept, and still finishes a marked snapshot', () => {
    const held = [
      at(1, local(10, 9)),
      at(2, local(10, 21), { pruning: true }),
      at(3, local(20, 9)),
      at(4, local(20, 10)),
    ];
    expect(expiredIds(held, NOW)).toEqual([2, 3]);
    expect(expiredIds(held, local(5, 12))).toEqual([2]);
  });

  it('what a prune left expires nothing more', () => {
    const held = Array.from({ length: 200 }, (_, n) => at(n + 1, NOW - n * 3_600_000));
    const gone = new Set(expiredIds(held, NOW));
    expect(gone.size).toBeGreaterThan(0);
    expect(
      expiredIds(
        held.filter((s) => !gone.has(s.id)),
        NOW,
      ),
    ).toEqual([]);
  });
});
