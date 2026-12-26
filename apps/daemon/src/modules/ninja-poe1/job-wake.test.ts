// @layer unit. S23 R25: an ask that flips the ninja-poe1 mark requests the job's tick at once through the real job
// scheduler (`createJob`, a hand-driven monotonic clock): no wait for the backed-off gap, one request per flip, a fresh pass
// requests nothing, a refusing bank is retried only on the scheduler's own gap, and a stop leaves no timer behind.
import type { Grant } from '@exile-workbench/trade';
import { createJob } from '@exile-workbench/workers';
import { describe, expect, it } from 'vitest';
import { fakeClock, gapsOf } from '../../job-clock.testing.ts';
import { NINJA_POE1_JOB_SPEC, createNinjaPoe1Job, densePath } from './job.ts';
import { denseOf, leagueOf, ok, tickParts } from './ninja-poe1.testkit.ts';

const LEAGUE = leagueOf();
/** The job's interval doubles from 60000 to its 300000 ceiling over the first ticks that send nothing. */
const BACKED_OFF_MS = 800_000;

/** The production wiring of tick and job on the hand clock, PoE1 not running, the job started. */
const wired = (
  o: { readonly grant?: (req: unknown, signal: AbortSignal) => Promise<Grant> } = {},
) => {
  const hand = fakeClock(0);
  const parts = tickParts({
    answers: [ok(denseOf())],
    game: 'poe2',
    clock: hand.clock,
    ...(o.grant === undefined ? {} : { grant: o.grant }),
  });
  const requests = { n: 0 };
  const { job, asked } = createNinjaPoe1Job(parts.deps, (tick) => {
    const inner = createJob(
      { ...NINJA_POE1_JOB_SPEC, enabled: () => true, tick },
      { clock: hand.clock, wallMs: parts.deps.wallMs, rng: () => 0.5 },
    );
    return {
      ...inner,
      request: (r: { readonly force: boolean }) => {
        requests.n += 1;
        return inner.request(r);
      },
    };
  });
  job.start();
  return { ...parts, hand, job, asked: () => asked(LEAGUE), requests };
};

describe("ninja-poe1 ask's wake (S23 R25)", () => {
  it('with the gap backed off to its ceiling, an ask with no pass sends within a few ms of fake time, and exactly once', async () => {
    const w = wired();
    await w.hand.advance(BACKED_OFF_MS);
    expect(w.sent).toHaveLength(0);
    expect(w.asked()).toBeNull();
    await w.hand.advance(5);
    expect(w.sent.map((s) => s.path)).toEqual([densePath(LEAGUE)]);
    await w.hand.advance(3_600_000);
    expect([w.sent.length, w.requests.n]).toEqual([1, 1]);
    w.job.stop();
  });

  it('ten asks in a row cause one request and one send', async () => {
    const w = wired();
    await w.hand.advance(BACKED_OFF_MS);
    for (let i = 0; i < 10; i += 1) {
      w.asked();
    }
    await w.hand.advance(5);
    expect([w.requests.n, w.sent.length]).toEqual([1, 1]);
    w.job.stop();
  });

  it('an ask while a pass younger than the window exists requests nothing', async () => {
    const w = wired();
    await w.hand.advance(BACKED_OFF_MS);
    await w.storeAt(BACKED_OFF_MS - 60_000);
    expect(w.asked()?.league).toBe(LEAGUE);
    await w.hand.advance(5);
    expect([w.requests.n, w.sent.length]).toEqual([0, 0]);
    w.job.stop();
  });

  it('a refusing bank keeps the mark and is retried only on the scheduler gap: asks every 10 s for 5 min make 1 request and 2 acquires (the requested tick and one scheduled at the 300000 ms ceiling)', async () => {
    const w = wired({ grant: async () => Promise.resolve({ kind: 'stopped' } as const) });
    await w.hand.advance(BACKED_OFF_MS);
    for (let s = 0; s < 30; s += 1) {
      w.asked();
      await w.hand.advance(10_000);
    }
    expect(w.requests.n).toBe(1);
    expect(w.grants).toHaveLength(2);
    expect(w.sent).toHaveLength(0);
    w.job.stop();
  });

  it('a stop during the requested tick leaves no pending timer', async () => {
    const w = wired({
      grant: async (_req, signal) =>
        new Promise<Grant>((resolve) => {
          signal.addEventListener('abort', () => {
            resolve({ kind: 'stopped' });
          });
        }),
    });
    await w.hand.advance(BACKED_OFF_MS);
    w.asked();
    await w.hand.advance(1);
    expect(w.grants).toHaveLength(1);
    w.job.stop();
    await w.hand.advance(1);
    expect([w.hand.pending(), w.sent.length]).toEqual([0, 0]);
  });

  it('asks every 60 s for 6 h of fake time: every gap between sends is at least 1800000 ms', async () => {
    const w = wired();
    for (let t = 0; t < 6 * 3_600_000; t += 60_000) {
      w.asked();
      await w.hand.advance(60_000);
    }
    const gaps = gapsOf(w.lines.map((line) => line.ts));
    expect(w.lines.length).toBeGreaterThan(1);
    expect(gaps.filter((gap) => gap < 1_800_000)).toEqual([]);
    w.job.stop();
  });

  it('with a refusing bank, asks every 60 s for 6 h from the backed-off gap make at most 6 h / 300000 + 1 acquires', async () => {
    const w = wired({ grant: async () => Promise.resolve({ kind: 'stopped' } as const) });
    await w.hand.advance(BACKED_OFF_MS);
    for (let t = 0; t < 6 * 3_600_000; t += 60_000) {
      w.asked();
      await w.hand.advance(60_000);
    }
    expect(w.grants.length).toBeLessThanOrEqual((6 * 3_600_000) / 300_000 + 1);
    expect(w.sent).toHaveLength(0);
    w.job.stop();
  });
});
