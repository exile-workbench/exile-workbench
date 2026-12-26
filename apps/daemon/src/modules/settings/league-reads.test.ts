// @layer unit. S16 R36, A1 (review W1, S2): the watch's read schedule on a fake clock against a client whose memo holds a
// list 3 599 000 ms (`packages/trade/src/client/cache.ts`): a new league shows within 300 000 ms of the memo's expiry,
// a failing read still sets the next timer, and stop ends the reads.
import { describe, expect, it } from 'vitest';
import {
  LEAGUE_READ_EVERY_MS,
  LEAGUE_RETRY_AFTER_FAILURE_MS,
  scheduleLeagueReads,
} from './league-reads.ts';

const MEMO_MS = 3_599_000;
// Review N3: after a failed read the next one is an hour later.
const HOUR_MS = 3_600_000;

/** A fake clock whose timers fire in order on advance. */
const clockOf = () => {
  type Timer = { at: number; fn: () => void; live: boolean };
  const timers: Timer[] = [];
  const state = { now: 0, timers };
  return {
    now: () => state.now,
    setTimer: (ms: number, fn: () => void) => {
      const timer = { at: state.now + ms, fn, live: true };
      state.timers.push(timer);
      return () => {
        timer.live = false;
      };
    },
    advanceTo: async (ms: number) => {
      for (;;) {
        // A read is async: its promise chain settles (and sets its next timer) before the timers are looked at.
        for (let tick = 0; tick < 5; tick += 1) {
          await Promise.resolve();
        }
        const next = state.timers
          .filter((t) => t.live && t.at <= ms)
          .sort((a, b) => a.at - b.at)[0];
        if (next === undefined) {
          break;
        }
        next.live = false;
        state.now = next.at;
        next.fn();
      }
      state.now = ms;
    },
    pending: () => state.timers.filter((t) => t.live).length,
  };
};

describe('league read schedule', () => {
  it('a list held in the memo since before start shows the new league within 300 000 ms of the memo expiring', async () => {
    const clock = clockOf();
    // The overlay filled the memo 3 598 000 ms before the watch's first read; the league launches at 2 000 ms.
    const ids: readonly string[] = ['Standard'];
    const memo = { atMs: -3_598_000, ids };
    const launchMs = 2_000;
    const seen: string[][] = [];
    const refresh = async (): Promise<boolean> => {
      if (clock.now() - memo.atMs >= MEMO_MS) {
        memo.atMs = clock.now();
        memo.ids = clock.now() >= launchMs ? ['Conquerors of Wraeclast', 'Standard'] : ['Standard'];
      }
      seen.push([...memo.ids]);
      return Promise.resolve(true);
    };
    const stop = scheduleLeagueReads({
      refresh,
      setTimer: clock.setTimer,
      awaitingChallenge: () => false,
      onError: () => undefined,
    });
    await clock.advanceTo(0);
    const expiresMs = memo.atMs + MEMO_MS;

    await clock.advanceTo(expiresMs + LEAGUE_READ_EVERY_MS);
    expect(seen.at(-1)).toContain('Conquerors of Wraeclast');
    expect(LEAGUE_READ_EVERY_MS).toBeLessThanOrEqual(300_000);
    stop();
  });

  // Review N3: a failing read with the held list over an hour old makes a GGG request each time: back off to an hour.
  it('over two hours of failing reads the list is asked three times, not every 300 000 ms; a good read returns to 300 000 ms', async () => {
    const clock = clockOf();
    const state = { calls: 0, ok: false };
    const stop = scheduleLeagueReads({
      refresh: async () => {
        state.calls += 1;
        return Promise.resolve(state.ok);
      },
      setTimer: clock.setTimer,
      awaitingChallenge: () => false,
      onError: () => undefined,
    });
    await clock.advanceTo(2 * HOUR_MS);
    expect(state.calls).toBe(3);

    state.ok = true;
    await clock.advanceTo(3 * HOUR_MS + 2 * LEAGUE_READ_EVERY_MS);
    expect(state.calls).toBe(6);
    stop();
  });

  // Review W3 (amendment of 10.12.2026): on release night the site fails often; while no challenge league is held a
  // failed read is retried at the watch's own pace, after it the hour returns.
  it('failing reads while no challenge league is held retry every 300 000 ms; once one is held, an hour', async () => {
    const clock = clockOf();
    const state = { calls: 0, awaiting: true };
    const stop = scheduleLeagueReads({
      refresh: async () => {
        state.calls += 1;
        return Promise.resolve(false);
      },
      setTimer: clock.setTimer,
      awaitingChallenge: () => state.awaiting,
      onError: () => undefined,
    });
    await clock.advanceTo(HOUR_MS - 1);
    expect(state.calls).toBe(12);

    state.awaiting = false;
    await clock.advanceTo(HOUR_MS);
    await clock.advanceTo(2 * HOUR_MS - 1);
    expect(state.calls).toBe(13);
    stop();
  });

  it('a read that throws still sets the next timer; stop leaves none', async () => {
    const clock = clockOf();
    let calls = 0;
    const errors: unknown[] = [];
    const stop = scheduleLeagueReads({
      refresh: async () => {
        calls += 1;
        return Promise.reject(new Error('read failed'));
      },
      setTimer: clock.setTimer,
      awaitingChallenge: () => false,
      onError: (e) => errors.push(e),
    });
    await clock.advanceTo(LEAGUE_RETRY_AFTER_FAILURE_MS);
    expect(calls).toBe(2);
    expect(errors).toHaveLength(2);
    expect(clock.pending()).toBe(1);

    stop();
    await clock.advanceTo(LEAGUE_RETRY_AFTER_FAILURE_MS * 3);
    expect(calls).toBe(2);
  });
});
