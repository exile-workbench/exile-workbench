// @layer unit. S37 R11 (review NW3, NC1): the job never serves an exalted-quoted Currency as held, drops a pass
// whose own Currency is refused (a failed tick, a new pass after), and is never failed by a left-out exalted type.
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema, NinjaExchangeOverviewSchema, parseJson } from '@exile-workbench/contracts';
import { rateTableOf, runRatesOf } from '@exile-workbench/pricing';
import type { NinjaPassRow } from '@exile-workbench/store';
import { describe, expect, it } from 'vitest';
import { mostPerWindow } from '../../job-clock.testing.ts';
import { earlierRow, exaltedCurrencyAnswer } from './full-pass.testkit.ts';
import { HOUR_MS, jobRig, SHA, WALL0 } from './ninja-job.testkit.ts';

const LEAGUE = LeagueIdSchema.parse('Forbidden Rites');
const OLD_MS = WALL0 - 4 * HOUR_MS;

/** The recorded divine-quoted Currency at an exalted rate of 8000, its exalted line moved with it (S37 R11, review W1). */
const divineCurrencyAt8000 = (): string => {
  const recorded = parseJson(
    readFixture('packages/pricing/src/ninja/fixtures/poe2-exchange-currency.json'),
    NinjaExchangeOverviewSchema,
    'currency',
  );
  if (!recorded.ok) {
    throw new Error('the Currency fixture does not parse');
  }
  const core = { ...recorded.value.core, rates: { chaos: 10.67, exalted: 8000 } };
  const lines = recorded.value.lines.map((line) =>
    line.id === 'exalted' ? { ...line, primaryValue: 1 / 8000 } : line,
  );
  return JSON.stringify({ ...recorded.value, core, lines });
};

/** The recorded divine-quoted Currency as downloaded: 761.1 exalted per divine. */
const divineCurrency = (): string =>
  readFixture('packages/pricing/src/ninja/fixtures/poe2-exchange-currency.json');

const EXALTED_BREACH = JSON.stringify({
  core: { primary: 'exalted', rates: { chaos: 0.025, divine: 1 / 8000 } },
  lines: [{ id: 'stone', primaryValue: 1200, volumePrimaryValue: 5000 }],
  items: [{ id: 'stone', name: 'Breachstone' }],
});

const at761 = (): NinjaPassRow[] =>
  [1, 2, 3].map((id) =>
    earlierRow({ league: LEAGUE, id, divineChaos: 10.67, wallMs: OLD_MS, currencySha256: SHA }),
  );

/** A new league (no history) whose Currency is 3x off the independent rate: every pass refused (S37 R11). */
const refusedRig = () =>
  jobRig({
    league: LEAGUE,
    history: [],
    bodies: { Currency: divineCurrency() },
    independentRate: () => 761.1 * 3,
  });

const exaltedCurrency = (divineRow: number): string =>
  exaltedCurrencyAnswer({ divineRow, wallMs: WALL0 }).body;

describe('ninja job re-base', () => {
  it('NW3: an exalted-quoted Currency is never served held; the completed pass is stored re-based', async () => {
    const r = jobRig({
      league: LEAGUE,
      history: [],
      bodies: { Currency: exaltedCurrency(400) },
    });
    r.job.start();
    await r.advance(30_000);
    expect(r.job.view(LEAGUE)).toMatchObject({ kind: 'missing' });
    await r.advance(420_000);
    expect(r.inserted()).toHaveLength(1);
    expect(r.job.view(LEAGUE)).toMatchObject({ kind: 'ready', from: { source: 'archived' } });
    await r.job.stop();
  });

  it('NW3: a pass whose own exalted Currency is refused is dropped (a failed tick), nothing stored, and a new pass starts', async () => {
    const r = jobRig({
      league: LEAGUE,
      history: at761(),
      bodies: { Currency: exaltedCurrency(8000) },
    });
    r.job.start();
    await r.advance(420_000);
    expect(r.inserted()).toHaveLength(0);
    expect(r.logs).toContainEqual({
      event: 'ninja.pass-dropped',
      league: LEAGUE,
      why: 'not-rebased',
    });
    const dropAt = r.logs.findIndex((l) => l['why'] === 'not-rebased');
    // underWay was cleared: a later tick downloads a new pass.
    await r.advance(120_000);
    expect(r.logs.slice(dropAt + 1).some((l) => l['event'] === 'ninja.downloaded')).toBe(true);
    await r.job.stop();
  });

  it('NC1: a divine Currency at 8000 with an exalted Breach is stored with Breach missing, no pass dropped, no stand-down', async () => {
    const r = jobRig({
      league: LEAGUE,
      history: at761(),
      bodies: { Currency: divineCurrencyAt8000(), Breach: EXALTED_BREACH },
    });
    r.job.start();
    await r.advance(420_000);
    expect(r.inserted()).toHaveLength(1);
    expect(r.inserted()[0]?.missing).toContain('Breach');
    expect(r.logs.some((l) => l['event'] === 'ninja.pass-dropped')).toBe(false);
    expect(r.job.status().standDownUntilMs).toBeNull();
    await r.job.stop();
  });

  // Amendment 11.12.2026 (S37 R11 amendment, approved): the refusal is a read with a refused result, not a failed
  // tick, so a fast-moving first hour never stands poe.ninja down for the next one.
  it('W10: a new league whose Currency is 3x off the independent rate ends rate-refused: nothing stored, the pass dropped, no failed tick', async () => {
    const r = refusedRig();
    r.job.start();
    const outcomes: unknown[] = [];
    for (let ms = 0; ms < 420_000; ms += 10_000) {
      await r.advance(10_000);
      outcomes.push(r.job.status().lastOutcome);
    }
    expect(outcomes).not.toContain('failed');
    expect(r.inserted()).toHaveLength(0);
    expect(r.logs).toContainEqual(
      expect.objectContaining({ event: 'ninja.new-league-refused', league: LEAGUE }),
    );
    expect(r.logs).toContainEqual({
      event: 'ninja.pass-dropped',
      league: LEAGUE,
      why: 'rate-refused',
    });
    await r.job.stop();
  });

  it('a refusal lasting 2 h: no stand-down, the passes repeat at the click pacing (at most 3 sends a minute) after a 300000 ms hold each, the refusal warned once', async () => {
    const r = refusedRig();
    r.job.start();
    const stoodDown = { seen: false };
    for (let minute = 0; minute < 120; minute += 1) {
      await r.advance(60_000);
      stoodDown.seen ||= r.job.status().standDownUntilMs !== null;
    }
    expect(stoodDown.seen).toBe(false);
    expect(r.inserted()).toHaveLength(0);
    expect(mostPerWindow(r.sends)).toBeLessThanOrEqual(3);
    expect(r.sends.length).toBeGreaterThan(2 * 15);
    // Part D: 15 sends a pass, then the 300000 ms hold: 156 in 2 h counted 23.12.2026 (at 14 types 146, 278 without the hold).
    expect(r.sends.length).toBeLessThanOrEqual(160);
    expect(r.logs.filter((l) => l['event'] === 'ninja.new-league-refused')).toHaveLength(1);
    // Review W3: the refusal is on the job's status, so the Jobs and Status screens do not read it as healthy.
    expect(r.job.status().warning).toBe(
      "poe.ninja's new-league rates refused: more than 2x off the independent rate",
    );
    await r.job.stop();
  });

  it('part D: after a refusal the next pass waits the 300000 ms hold, a forced run included; a refusal that clears stores within one hold and a pass', async () => {
    const independent = { now: 761.1 * 3 };
    const r = jobRig({
      league: LEAGUE,
      history: [],
      bodies: { Currency: divineCurrency() },
      independentRate: () => independent.now,
    });
    r.job.start();
    const refusedAt = { ms: -1 };
    for (let s = 0; s < 60 && refusedAt.ms < 0; s += 1) {
      await r.advance(10_000);
      refusedAt.ms = r.job.status().warning === undefined ? -1 : r.sends.length;
    }
    expect(refusedAt.ms).toBeGreaterThan(0);
    const sentBefore = r.sends.length;
    const lastSend = r.sends.at(-1) ?? 0;

    expect(await r.job.runNow({ force: true })).toBe('unchanged');
    await r.advance(280_000);
    expect(r.sends).toHaveLength(sentBefore);

    independent.now = 761.1;
    await r.advance(300_000 + 390_000 + 420_000);
    expect((r.sends[sentBefore] ?? 0) - lastSend).toBeGreaterThanOrEqual(300_000);
    expect(r.inserted()).toHaveLength(1);
    expect(r.job.status().warning).toBeUndefined();
    await r.job.stop();
  });

  it('W7: a held Currency 3x off the independent rate is never served to a price run', async () => {
    const r = refusedRig();
    r.job.start();
    await r.advance(30_000);
    const view = r.job.view(LEAGUE);
    expect(view).toMatchObject({ kind: 'missing' });
    expect(rateTableOf(view)).toBeNull();
    await r.job.stop();
  });

  it('W7: a held Currency with no independent rate is served held, marked unconfirmed, and a run carries the warning', async () => {
    const r = jobRig({
      league: LEAGUE,
      history: [],
      bodies: { Currency: divineCurrency() },
      independentRate: () => null,
    });
    r.job.start();
    await r.advance(30_000);
    const view = r.job.view(LEAGUE);
    expect(view).toMatchObject({ kind: 'ready', from: { source: 'held' } });
    const run = runRatesOf({ ninja: rateTableOf(view), view, fallback: null });
    expect(run.ok && run.warnings).toEqual([
      "poe.ninja's 761.1 exalted per divine is not confirmed: the league is new (0 earlier updates), and neither the game's currency exchange nor the trade site has a rate to check it against",
    ]);
    await r.job.stop();
  });

  it('W7: with 3 earlier passes the held view is the one served without the check and the rate is never read', async () => {
    let reads = 0;
    const checked = jobRig({
      league: LEAGUE,
      history: at761(),
      bodies: { Currency: divineCurrency() },
      independentRate: () => {
        reads += 1;
        return 761.1 * 3;
      },
    });
    const unchecked = jobRig({
      league: LEAGUE,
      history: at761(),
      bodies: { Currency: divineCurrency() },
    });
    checked.job.start();
    unchecked.job.start();
    await checked.advance(30_000);
    await unchecked.advance(30_000);
    expect(JSON.stringify(checked.job.view(LEAGUE))).toBe(
      JSON.stringify(unchecked.job.view(LEAGUE)),
    );
    expect(checked.job.view(LEAGUE)).toMatchObject({ kind: 'ready' });
    expect(reads).toBe(0);
    await checked.job.stop();
    await unchecked.job.stop();
  });
});
