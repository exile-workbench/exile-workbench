// @layer unit. S37 AC3, AC5, AC6, AC7, AC8, AC13 (R1, R5, R6, R9-R11, R13): poe.ninja first, then the digest hour while
// servable, then the live exchange, else the refusal naming all three; a not-divine poe.ninja answer leaves the run to the
// fallback.
import { readFixture } from '@exile-workbench/config/testing';
import {
  CurrencyIdSchema,
  CxDigestSchema,
  LeagueIdSchema,
  parseJson,
  type CxDigest,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { checkAnswer } from '../ninja/check-answer.ts';
import type { RateTable } from '../ninja/types.ts';
import { derivePriceTable } from '../ninja/derive.ts';
import { rateTableOf } from '../ninja/rate-table.ts';
import { buildNinjaView } from '../ninja/view.ts';
import {
  DIGEST_SERVABLE_MS,
  EXCHANGE_SERVABLE_MS,
  fallbackRatesOf,
  fallbackRatesStale,
  runRatesOf,
  type FallbackHeld,
  type HeldExchange,
} from './fallback.ts';

const HOUR = 3_600_000;
const HOUR_START = 1_796_824_800_000;
const HOUR_END = HOUR_START + HOUR;
const SHA = 'b'.repeat(64);
const STANDARD = LeagueIdSchema.parse('Standard');
const NEW_LEAGUE = LeagueIdSchema.parse('Fate of the Vaal');
const divine = CurrencyIdSchema.parse('divine');
const exalted = CurrencyIdSchema.parse('exalted');
const chaos = CurrencyIdSchema.parse('chaos');

const digest = (): CxDigest => {
  const parsed = parseJson(
    readFixture('packages/pricing/src/rates-fallback/fixtures/cx-digest-poe2.json'),
    CxDigestSchema,
    'cx-digest-poe2.json',
  );
  if (!parsed.ok) {
    throw new Error('the digest fixture does not parse');
  }
  return parsed.value;
};

const missingView = (league = STANDARD, wallMs = HOUR_END) =>
  buildNinjaView({
    league,
    newestRow: null,
    heldCurrency: null,
    enabled: true,
    storeReason: null,
    fill: { state: 'idle', waitMs: null },
    wallMs,
  });

const ninjaTable = (): RateTable => ({
  rateOf: (currency) => (currency === 'chaos' ? 1 : 100),
  from: { source: 'archived', downloadedMs: 1, bodySha256: 'c'.repeat(64), overviewId: 7 },
});

const heldDigest = () => ({ hourStartMs: HOUR_START, bodySha256: SHA, digest: digest() });

const exchangeRead = (league: string, kept = 6): HeldExchange => ({
  kind: 'read',
  league,
  downloadedMs: HOUR_END,
  bodySha256: SHA,
  exaltedPerDivine: { rate: kept >= 5 ? 50 : null, kept },
  chaosPerExalted: { rate: kept >= 5 ? 0.5 : null, kept: kept + 3 },
});

type At = { readonly league?: string; readonly wallMs?: number; readonly ninja?: RateTable };

const run = (held: FallbackHeld, at: At = {}) => {
  const league = LeagueIdSchema.parse(at.league ?? STANDARD);
  const wallMs = at.wallMs ?? HOUR_END;
  return runRatesOf({
    ninja: at.ninja ?? null,
    view: missingView(league, wallMs),
    fallback: fallbackRatesOf(held, league, wallMs),
  });
};

// S16 A16 (PoE2 1.0, 11.12.2026): a digest hour or an exchange read from before the game's league epoch priced another
// economy under the same league name: not servable; with no epoch everything serves as before.
describe('the league epoch (S16 A16)', () => {
  it('a digest hour that started before the epoch is not servable, the exchange answers; one at or after it serves', () => {
    const held = { digest: heldDigest(), exchange: exchangeRead(STANDARD) };
    const before = fallbackRatesOf({ ...held, notBeforeMs: HOUR_START + 1 }, STANDARD, HOUR_END);
    expect(before.ok && before.table.from.source).toBe('trade-exchange');
    const at = fallbackRatesOf({ ...held, notBeforeMs: HOUR_START }, STANDARD, HOUR_END);
    expect(at.ok && at.table.from.source).toBe('cx-digest');
    const none = fallbackRatesOf({ ...held, notBeforeMs: null }, STANDARD, HOUR_END);
    expect(none.ok && none.table.from.source).toBe('cx-digest');
  });

  it('an exchange read before the epoch is not servable either: nothing serves, the refusal names both reasons', () => {
    const held = { digest: heldDigest(), exchange: exchangeRead(STANDARD) };
    expect(fallbackRatesOf({ ...held, notBeforeMs: HOUR_END + 1 }, STANDARD, HOUR_END)).toEqual({
      ok: false,
      digestWhy: `the held hour (${new Date(HOUR_END).toISOString()}) is from before the league list changed`,
      exchangeWhy: 'the last read is from before the league list changed',
    });
    expect(fallbackRatesOf({ ...held, notBeforeMs: HOUR_END }, STANDARD, HOUR_END).ok).toBe(true);
  });
});

describe('a cached run on fallback rates (S37 R14, review W3)', () => {
  it('is stale once its source is past that source servable window, never for poe.ninja rates', () => {
    const at = (source: 'cx-digest' | 'trade-exchange' | 'archived') => ({
      source,
      downloadedMs: HOUR_END,
      bodySha256: SHA,
    });
    expect(fallbackRatesStale(at('cx-digest'), HOUR_END + DIGEST_SERVABLE_MS - 1)).toBe(false);
    expect(fallbackRatesStale(at('cx-digest'), HOUR_END + DIGEST_SERVABLE_MS)).toBe(true);
    expect(fallbackRatesStale(at('trade-exchange'), HOUR_END + EXCHANGE_SERVABLE_MS - 1)).toBe(
      false,
    );
    expect(fallbackRatesStale(at('trade-exchange'), HOUR_END + EXCHANGE_SERVABLE_MS)).toBe(true);
    expect(fallbackRatesStale(at('archived'), HOUR_END + 100 * DIGEST_SERVABLE_MS)).toBe(false);
  });
});

describe('the PoE2 run rates (S37 R1)', () => {
  it('reads poe.ninja first even with a servable digest hour (AC5)', () => {
    const rates = run({ digest: heldDigest(), exchange: null }, { ninja: ninjaTable() });
    expect(rates).toMatchObject({ ok: true, warnings: [] });
    expect(rates.ok && rates.rates.from.source).toBe('archived');
  });

  it('prices off the digest hour when poe.ninja has none, and names it (AC5, R6, R10)', () => {
    const rates = run({ digest: heldDigest(), exchange: exchangeRead('Standard') });
    if (!rates.ok) {
      throw new Error(rates.text ?? 'no rates and no refusal text');
    }
    const chaosPerDivine = 33031 / 5587;
    expect(rates.rates.from).toEqual({
      source: 'cx-digest',
      downloadedMs: HOUR_END,
      bodySha256: SHA,
    });
    expect(rates.rates.rateOf(divine)).toBe(chaosPerDivine);
    expect(rates.rates.rateOf(exalted)).toBe(chaosPerDivine / (68198 / 66));
    expect(rates.rates.rateOf(chaos)).toBe(1);
    expect(rates.rates.rateOf(CurrencyIdSchema.parse('annul'))).toBeNull();
    expect(rates.warnings).toEqual([
      "rates from the game's currency exchange, the hour to 09.12.2026 15:00 UTC: poe.ninja has no usable rates for Standard (poe.ninja: no servable PoE2 overview of the league)",
    ]);
  });

  it('returns to poe.ninja at the next run once its pass is servable (AC5)', () => {
    const held = { digest: heldDigest(), exchange: null };
    expect(run(held)).toMatchObject({ ok: true, rates: { from: { source: 'cx-digest' } } });
    expect(run(held, { ninja: ninjaTable() })).toMatchObject({
      ok: true,
      rates: { from: { source: 'archived' } },
    });
  });

  it('never serves a digest hour that ended 4 h ago or more (AC3, R5)', () => {
    const atBound = HOUR_END + DIGEST_SERVABLE_MS;
    expect(run({ digest: heldDigest(), exchange: null }, { wallMs: atBound - 1 })).toMatchObject({
      ok: true,
    });
    const stale = run({ digest: heldDigest(), exchange: null }, { wallMs: atBound });
    expect(stale).toMatchObject({ ok: false });
    expect(!stale.ok && stale.text).toContain(
      'exchange digest: the held hour (2026-12-09T15:00:00.000Z) is older than 4 h',
    );
  });

  it("prices a new league's first hour off the live exchange when the digest has no market for it (AC6)", () => {
    const rates = run(
      { digest: heldDigest(), exchange: exchangeRead(NEW_LEAGUE) },
      { league: NEW_LEAGUE },
    );
    if (!rates.ok) {
      throw new Error(rates.text ?? 'no rates and no refusal text');
    }
    expect(rates.rates.from).toEqual({
      source: 'trade-exchange',
      downloadedMs: HOUR_END,
      bodySha256: SHA,
    });
    expect(rates.rates.rateOf(divine)).toBe(25);
    expect(rates.rates.rateOf(exalted)).toBe(0.5);
    expect(rates.warnings).toEqual([
      "rates from 6 live trade exchange offers at 09.12.2026 15:00 UTC: neither poe.ninja nor the game's currency exchange has usable rates for Fate of the Vaal (poe.ninja: no servable PoE2 overview of the league)",
    ]);
  });

  it('never serves an exchange read 15 min old or older, nor one under 5 offers (R8, R9)', () => {
    const old = run(
      { digest: null, exchange: exchangeRead(NEW_LEAGUE) },
      { league: NEW_LEAGUE, wallMs: HOUR_END + EXCHANGE_SERVABLE_MS },
    );
    expect(!old.ok && old.text).toContain('trade exchange: the last read is older than 15 min');
    const thin = run(
      { digest: null, exchange: exchangeRead(NEW_LEAGUE, 4) },
      { league: NEW_LEAGUE },
    );
    expect(!thin.ok && thin.text).toContain('trade exchange: 4 usable offers, 5 needed');
  });

  it('re-bases a poe.ninja Currency answer quoted in exalted through its divine row, and leaves one with no divine row to the digest, through S8 view (AC7, R11)', () => {
    // Rates per primary unit: per exalted when quoted in exalted, per divine (the same economy) when quoted in divines;
    // a divine-quoted exalted rate of 1 or less is its inverse and refused.
    const ratesIn = (primary: string) =>
      primary === 'exalted'
        ? { chaos: 0.2, exalted: 0.003, divine: 1 / 300 }
        : { chaos: 0.2 * 300, exalted: 300 };
    const quotedIn = (primary: string, divineRow = 300) =>
      JSON.stringify({
        core: { primary, rates: ratesIn(primary) },
        lines: [{ id: 'divine', primaryValue: divineRow }],
        items: [{ id: 'divine', name: 'Divine Orb', category: 'Currency' }],
      });
    // The pass's Currency answer as production serves it (review NW1): an answer that checks is stored as a row and
    // read `archived`; an exalted-quoted Currency is never held.
    const viewOf = (primary: string, divineRow = 300) => {
      const checked = checkAnswer('Currency', { status: 200, body: quotedIn(primary, divineRow) });
      const newestRow = checked.ok
        ? {
            id: 1,
            firstDownloadMs: HOUR_END,
            table: derivePriceTable({
              bodies: [{ type: 'Currency', overview: checked.value }],
              currencySha256: SHA,
              tradeTagToRefName: new Map(),
              history: [],
            }),
          }
        : null;
      return buildNinjaView({
        league: STANDARD,
        newestRow,
        heldCurrency: null,
        enabled: true,
        storeReason: null,
        fill: { state: 'idle', waitMs: null },
        wallMs: HOUR_END,
      });
    };
    const ratesWith = (primary: string, divineRow = 300) => {
      const view = viewOf(primary, divineRow);
      return runRatesOf({
        ninja: rateTableOf(view),
        view,
        fallback: fallbackRatesOf({ digest: heldDigest(), exchange: null }, STANDARD, HOUR_END),
      });
    };
    // The positive control: the same answer quoted in divines is S8's own table, at the same chaos values (review W3).
    const divineQuoted = ratesWith('divine');
    expect(divineQuoted).toMatchObject({
      ok: true,
      rates: { from: { source: 'archived' } },
    });
    expect(divineQuoted.ok ? divineQuoted.rates.rateOf(divine) : null).toBe(60);
    expect(divineQuoted.ok ? divineQuoted.rates.rateOf(exalted) : null).toBe(0.2);
    // Quoted in exalted with a divine row of 300: poe.ninja's own table, chaos per divine = 0.2 chaos per exalted x 300.
    const rebased = ratesWith('exalted');
    expect(rebased).toMatchObject({ ok: true, rates: { from: { source: 'archived' } } });
    expect(rebased.ok ? rebased.rates.rateOf(divine) : null).toBe(0.2 * 300);
    expect(rebased.ok ? rebased.rates.rateOf(exalted) : null).toBe((0.2 * 300) / 300);
    expect(rebased.ok ? rebased.warnings : null).toEqual([
      'poe.ninja gave Currency prices in exalted: converted to divine at 300 exalted per divine of the same update',
    ]);
    expect(ratesWith('divine')).toMatchObject({ ok: true, warnings: [] });
    // Quoted in exalted with no usable divine row: refused (no-rate divine), the digest serves with its warning.
    for (const divineRow of [0, -300]) {
      expect(ratesWith('exalted', divineRow)).toMatchObject({
        ok: true,
        rates: { from: { source: 'cx-digest' } },
        warnings: [
          expect.stringContaining('poe.ninja has no usable rates for Standard (poe.ninja: '),
        ],
      });
    }
  });
  it('leaves the refusal text to the caller when no fallback module runs', () => {
    expect(runRatesOf({ ninja: null, view: missingView(), fallback: null })).toEqual({
      ok: false,
      text: null,
    });
  });

  it('refuses naming all three sources when none has a table (AC8, R13)', () => {
    const rates = run(
      { digest: heldDigest(), exchange: { kind: 'failed', league: NEW_LEAGUE, cause: 'ggg-429' } },
      { league: NEW_LEAGUE },
    );
    expect(rates).toEqual({
      ok: false,
      text: 'no fresh poe2 rates (divine, exalted): poe.ninja: no servable PoE2 overview of the league; exchange digest: the newest held hour (2026-12-09T15:00:00.000Z) has no market for Fate of the Vaal; trade exchange: the last read failed: ggg-429',
    });
    expect(run({ digest: null, exchange: null })).toEqual({
      ok: false,
      text: 'no fresh poe2 rates (divine, exalted): poe.ninja: no servable PoE2 overview of the league; exchange digest: no hour held yet; trade exchange: not read yet',
    });
  });
});
