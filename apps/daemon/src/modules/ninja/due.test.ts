// @layer unit. S8 Task 14 (R2, R8, R9, R29): what one tick of the ninja job is due to do, on injected clocks.
import {
  LeagueIdSchema,
  NINJA_EXCHANGE_TYPES,
  NINJA_TYPES,
  NinjaPriceTableSchema,
  type NinjaPriceTable,
} from '@exile-workbench/contracts';
import { buildNinjaView, newPass, nextType } from '@exile-workbench/pricing';
import { describe, expect, it } from 'vitest';
import { decideTick, firstDownloadMsOf } from './due.ts';
import { storedPassOf } from './start-read.ts';

const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const OTHER = LeagueIdSchema.parse('Standard');
const WALL_MS = 1_800_000_000_000;
const MONO_MS = 50_000_000;
const HOUR_MS = 3_600_000;
const INTEREST_MS = 2_700_000;

const TABLE: NinjaPriceTable = NinjaPriceTableSchema.parse({
  v: 1,
  divineChaos: 10,
  exaltedPerDivine: 500,
  exaltedChaos: 0.02,
  byTradeId: { chaos: 1, divine: 10, exalted: 0.02 },
  lines: {},
  readTypes: [...NINJA_EXCHANGE_TYPES],
  currencySha256: 'e36aedc27fe80e8dd151923d12b4422ad8a89b23d4938d9cf3e097f64f2c02e1',
});

const NOW = { monoMs: MONO_MS, wallMs: WALL_MS } as const;

type State = Parameters<typeof decideTick>[0];

// A league of interest (read just now) with no stored pass and none under way.
const state = (over: Partial<State>): State => ({
  league: LEAGUE,
  enabled: true,
  newestRow: null,
  underWay: null,
  lastReadMonoMs: MONO_MS,
  gameRunning: null,
  ...over,
});

const rowAged = (ageMs: number): State['newestRow'] => ({
  firstDownloadMs: WALL_MS - ageMs,
  table: TABLE,
  askedAll: true,
});

const actOf = (s: State): string => decideTick(s, NOW).act;

describe('due', () => {
  // S16 A16: a fresh row from before the league epoch is no stored pass: the job fetches the league's new economy.
  it('A16: a row 10 minutes old is fresh, the same row before the league epoch is not: the tick is no idle fresh', () => {
    expect(decideTick(state({ newestRow: rowAged(600_000) }), NOW)).toEqual({
      act: 'idle',
      why: 'fresh',
    });
    const before = state({ newestRow: rowAged(600_000), notBeforeMs: WALL_MS - 300_000 });
    expect(decideTick(before, NOW)).not.toEqual({ act: 'idle', why: 'fresh' });
    // Review W1: the epoch is always finite, so the first pass stored after it is fresh and the job stops fetching.
    const after = state({ newestRow: rowAged(600_000), notBeforeMs: WALL_MS - 700_000 });
    expect(decideTick(after, NOW)).toEqual({ act: 'idle', why: 'fresh' });
  });

  it('no league sends nothing and the view is missing no-league, a league change drops the pass under way unstored', () => {
    expect(decideTick(state({ league: null }), NOW)).toMatchObject({ act: 'idle' });
    expect(
      buildNinjaView({
        league: null,
        newestRow: null,
        heldCurrency: null,
        enabled: true,
        storeReason: null,
        fill: { state: 'idle', waitMs: null },
        wallMs: WALL_MS,
      }),
    ).toMatchObject({ kind: 'missing', reason: 'no-league' });

    const underWay = { league: OTHER, firstGrantMonoMs: MONO_MS - 1000 };
    expect(decideTick(state({ underWay }), NOW)).toMatchObject({ act: 'drop' });
    expect(actOf(state({ league: null, underWay }))).toBe('drop');
    expect(actOf(state({ underWay: { ...underWay, league: LEAGUE } }))).toBe('download');
  });

  it('a pass 3599999 ms old is not due and 3600000 ms starts one, a pass under way 3600000 ms past its first grant restarts at Currency, a row 60001 ms ahead starts a click fill, first_download_ms is min of the first answer and ts', () => {
    expect(actOf(state({ newestRow: rowAged(HOUR_MS - 1) }))).toBe('idle');
    expect(decideTick(state({ newestRow: rowAged(HOUR_MS) }), NOW)).toMatchObject({
      act: 'download',
      priority: 'background',
    });
    expect(decideTick(state({}), NOW)).toMatchObject({ act: 'download', priority: 'click' });

    const underWay = { league: LEAGUE, firstGrantMonoMs: MONO_MS - HOUR_MS };
    expect(actOf(state({ underWay }))).toBe('drop');
    expect(
      actOf(state({ underWay: { ...underWay, firstGrantMonoMs: MONO_MS - HOUR_MS + 1 } })),
    ).toBe('download');
    expect(actOf(state({ underWay: { ...underWay, firstGrantMonoMs: null } }))).toBe('download');
    // After the drop the pass starts again from a new pass: Currency first.
    expect(actOf(state({ underWay: null }))).toBe('download');
    expect(nextType(newPass(), MONO_MS)).toBe('Currency');

    expect(actOf(state({ newestRow: rowAged(-60_000) }))).toBe('idle');
    expect(decideTick(state({ newestRow: rowAged(-60_001) }), NOW)).toMatchObject({
      act: 'download',
      priority: 'click',
    });
    // A row that does not read is no pass: a fill at click.
    expect(
      decideTick(
        state({ newestRow: { firstDownloadMs: WALL_MS - 1000, table: null, askedAll: true } }),
        NOW,
      ),
    ).toMatchObject({ act: 'download', priority: 'click' });

    expect(firstDownloadMsOf(WALL_MS + 5, WALL_MS)).toBe(WALL_MS);
    expect(firstDownloadMsOf(WALL_MS - 5, WALL_MS)).toBe(WALL_MS - 5);
  });

  it('2700001 ms with no read and presence closed or unknown sends nothing and drops the pass, presence running downloads', () => {
    const lapsed = MONO_MS - INTEREST_MS - 1;
    const underWay = { league: LEAGUE, firstGrantMonoMs: MONO_MS - 1000 };
    for (const gameRunning of [false, null]) {
      expect(actOf(state({ lastReadMonoMs: lapsed, gameRunning }))).toBe('idle');
      expect(actOf(state({ lastReadMonoMs: null, gameRunning }))).toBe('idle');
      expect(actOf(state({ lastReadMonoMs: lapsed, gameRunning, underWay }))).toBe('drop');
    }
    expect(actOf(state({ lastReadMonoMs: MONO_MS - INTEREST_MS, gameRunning: false }))).toBe(
      'download',
    );
    expect(actOf(state({ lastReadMonoMs: lapsed, gameRunning: true }))).toBe('download');
    expect(actOf(state({ lastReadMonoMs: null, gameRunning: true, underWay }))).toBe('download');
  });

  it('ninja.enabled false sends nothing over 10 ticks and a stored pass 1 h old is still ready', () => {
    const rows = [null, rowAged(HOUR_MS), rowAged(4 * HOUR_MS)];
    const acts = Array.from({ length: 10 }, (_, tick) => {
      const now = { monoMs: MONO_MS + tick * 30_000, wallMs: WALL_MS + tick * 30_000 };
      const s = state({
        enabled: false,
        newestRow: rows[tick % rows.length] ?? null,
        gameRunning: true,
        lastReadMonoMs: now.monoMs,
      });
      return decideTick(s, now).act;
    });
    expect(acts).toEqual(Array.from({ length: 10 }, () => 'idle'));

    expect(
      buildNinjaView({
        league: LEAGUE,
        newestRow: { id: 1, firstDownloadMs: WALL_MS - HOUR_MS, table: TABLE },
        heldCurrency: null,
        enabled: false,
        storeReason: null,
        fill: { state: 'idle', waitMs: null },
        wallMs: WALL_MS,
      }),
    ).toMatchObject({ kind: 'ready', ageMs: HOUR_MS, refreshDue: true });
  });
});

describe('decideTick', () => {
  it('a fresh newest row whose types and missing leave a type unnamed is refresh-due at background, one naming every type is not', () => {
    const fresh = { firstDownloadMs: WALL_MS - 60_000, table: TABLE };
    expect(decideTick(state({ newestRow: { ...fresh, askedAll: false } }), NOW)).toEqual({
      act: 'download',
      priority: 'background',
      why: 'pass-due',
    });
    expect(decideTick(state({ newestRow: { ...fresh, askedAll: true } }), NOW)).toEqual({
      act: 'idle',
      why: 'fresh',
    });

    // The row's types and missing columns decide it.
    const row = (types: string, missing: string) =>
      storedPassOf({
        id: 1,
        league: LEAGUE,
        ts: WALL_MS,
        first_download_ms: WALL_MS,
        currency_sha256: 'e'.repeat(64),
        divine_chaos: 10,
        exalted_per_divine: 500,
        types,
        missing,
        parts: '{}',
        prices_v: 2,
        prices: JSON.stringify(TABLE),
        payload: '',
      }).askedAll;
    expect(row(JSON.stringify(NINJA_EXCHANGE_TYPES), '[]')).toBe(false);
    expect(row(JSON.stringify(NINJA_TYPES), '[]')).toBe(true);
    const [given, ...read] = NINJA_TYPES;
    expect(row(JSON.stringify(read), JSON.stringify([given]))).toBe(true);
    // A full row from before Forgemarks joined the table (23.12.2026).
    expect(row(JSON.stringify(NINJA_TYPES.filter((t) => t !== 'Forgemarks')), '[]')).toBe(false);
    expect(row('not json', 'not json')).toBe(false);
  });
});
