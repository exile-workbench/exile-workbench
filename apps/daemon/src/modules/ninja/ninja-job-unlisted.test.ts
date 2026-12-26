// @layer unit. Amendment 11.12.2026 (S8 R27 amendment, approved): a league with no stored pass whose Currency answers
// 200 with no lines (poe.ninja does not list it yet) is asked again after the 300000 ms pass hold, not stood down, for at
// most 14400000 ms; a real failure and a listed league that loses its lines keep the 3-failure stand-down.
import { LeagueIdSchema } from '@exile-workbench/contracts';
import type { NinjaPassRow } from '@exile-workbench/store';
import { describe, expect, it } from 'vitest';
import { gapsOf, mostPerWindow } from '../../job-clock.testing.ts';
import { currencyBody } from './download-step.testkit.ts';
import { earlierRow } from './full-pass.testkit.ts';
import { emptyBody, HOUR_MS, jobRig, MONO0, SHA, WALL0 } from './ninja-job.testkit.ts';

const LEAGUE = LeagueIdSchema.parse('Forbidden Rites');
const CAP_MS = 4 * HOUR_MS;

/** The kit's job: `listed` says whether poe.ninja lists the league now, `status` what every answer's status is. */
const rig = (o: {
  readonly seed: number;
  readonly listed: { now: boolean };
  readonly status?: number;
  readonly history?: readonly NinjaPassRow[];
  readonly notBeforeMs?: number;
}) => {
  const r = jobRig({
    notBeforeMs: () => o.notBeforeMs ?? null,
    league: LEAGUE,
    history: o.history ?? [],
    seed: o.seed,
    answer: (type) => ({
      body: type === 'Currency' && o.listed.now ? currencyBody() : emptyBody(),
      status: o.status ?? 200,
    }),
  });
  const standDowns: number[] = [];
  /** Advances minute by minute, noting each minute the job stands down. */
  const advance = async (ms: number): Promise<void> => {
    for (let left = ms; left > 0; left -= 60_000) {
      await r.advance(Math.min(60_000, left));
      if (r.job.status().standDownUntilMs !== null) {
        standDowns.push(r.now() - MONO0);
      }
    }
  };
  const sinceStart = (): number[] => r.currencyAt.map((t) => t - MONO0);
  return { job: r.job, advance, logs: r.logs, sinceStart, standDowns };
};
/** Today's path: 3 failed Currency ticks in 20 min stand the job down. */
const expectStandDownIn20Min = async (r: ReturnType<typeof rig>): Promise<void> => {
  r.job.start();
  await r.advance(20 * 60_000);
  expect(r.sinceStart()).toHaveLength(3);
  expect(r.standDowns.length).toBeGreaterThan(0);
};

describe('ninja job, a league poe.ninja does not list yet', () => {
  it('no stored pass: empty Currency answers are asked again every 300000-339000 ms with no stand-down until 14400000 ms, at most 12 in any hour and 1 in any minute', async () => {
    for (const seed of [1, 7920, 15839]) {
      const r = rig({ seed, listed: { now: false } });
      r.job.start();
      await r.advance(CAP_MS - 60_000);

      const sends = r.sinceStart();
      expect(r.standDowns).toStrictEqual([]);
      expect(Math.min(...gapsOf(sends))).toBeGreaterThanOrEqual(300_000);
      expect(Math.max(...gapsOf(sends))).toBeLessThanOrEqual(339_000);
      expect(mostPerWindow(sends)).toBe(1);
      const perHour = sends.map((s) => sends.filter((t) => t >= s && t - s < HOUR_MS).length);
      expect(Math.max(...perHour)).toBeLessThanOrEqual(12);
      expect(r.logs.filter((l) => l['event'] === 'ninja.unlisted-retry')).toHaveLength(1);
      // Review W1: the view says unlisted, not a fill under way.
      expect(r.job.view(LEAGUE)).toMatchObject({ kind: 'missing', fill: 'unlisted' });
      await r.job.stop();
    }
  });

  it('the cap: from 14400000 ms after the first empty answer the job falls back to 3 failed ticks and the 3600000 ms stand-down, all night', async () => {
    const r = rig({ seed: 1, listed: { now: false } });
    r.job.start();
    await r.advance(10 * HOUR_MS);

    const sends = r.sinceStart();
    const capped = r.logs.filter((l) => l['event'] === 'ninja.unlisted-cap');
    expect(capped).toHaveLength(1);
    expect(r.standDowns.length).toBeGreaterThan(0);
    expect(Math.min(...r.standDowns)).toBeGreaterThanOrEqual(CAP_MS);
    // After the cap: 3 sends 300000 ms apart, then an hour with none, as today.
    const late = sends.filter((t) => t >= CAP_MS + HOUR_MS);
    const perHour = late.map((s) => late.filter((t) => t >= s && t - s < HOUR_MS).length);
    expect(Math.max(...perHour)).toBeLessThanOrEqual(3);
    // The whole night: at most 48 before the cap and 3 per hour after it.
    expect(sends.length).toBeLessThanOrEqual(48 + 3 * 7);
    await r.job.stop();
  });

  it('a real failure (every answer a 500) with no stored pass keeps the stand-down after 3 failed ticks', async () => {
    const r = rig({ seed: 1, listed: { now: true }, status: 500 });
    await expectStandDownIn20Min(r);
    await r.job.stop();
  });

  it('a league with a stored pass whose Currency turns empty keeps the stand-down after 3 failed ticks and the pass hour (R8, review W2): the pass is dropped as too long after the stand-down', async () => {
    // A row 2 h old: refresh-due, so the job downloads, and the league is known to poe.ninja.
    const history = [
      earlierRow({
        league: LEAGUE,
        id: 1,
        divineChaos: 10.67,
        wallMs: WALL0 - HOUR_MS,
        currencySha256: SHA,
      }),
    ];
    const r = rig({ seed: 1, listed: { now: false }, history });
    await expectStandDownIn20Min(r);

    await r.advance(55 * 60_000);
    expect(r.logs).toContainEqual({
      event: 'ninja.pass-dropped',
      league: LEAGUE,
      why: 'pass-too-long',
    });
    await r.job.stop();
  });
  it('league epoch (S16 A16): a league whose only stored pass predates the epoch (the new Standard) counts as no stored pass: empty answers retry at the pass hold with no stand-down', async () => {
    // The old economy's pass, 2 h before the epoch: refresh-due and not this league's pass.
    const history = [
      earlierRow({
        league: LEAGUE,
        id: 1,
        divineChaos: 10.67,
        wallMs: WALL0 - HOUR_MS,
        currencySha256: SHA,
      }),
    ];
    const r = rig({ seed: 1, listed: { now: false }, history, notBeforeMs: WALL0 - 60_000 });
    r.job.start();
    await r.advance(30 * 60_000);
    expect(r.standDowns).toStrictEqual([]);
    expect(r.sinceStart().length).toBeGreaterThanOrEqual(5);
    expect(r.job.view(LEAGUE)).toMatchObject({ kind: 'missing', fill: 'unlisted' });
    await r.job.stop();
  });

  it('a restart or a second job starts with no memory of the cap: a fresh job after one capped keeps the short cadence', async () => {
    const capped = rig({ seed: 1, listed: { now: false } });
    capped.job.start();
    await capped.advance(CAP_MS + HOUR_MS);
    expect(capped.standDowns.length).toBeGreaterThan(0);
    await capped.job.stop();

    const fresh = rig({ seed: 1, listed: { now: false } });
    fresh.job.start();
    await fresh.advance(HOUR_MS);
    expect(fresh.standDowns).toStrictEqual([]);
    expect(fresh.sinceStart().length).toBeGreaterThan(3);
    await fresh.job.stop();
  });
});
