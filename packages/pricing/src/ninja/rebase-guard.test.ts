// @layer unit. S37 R11 (review C1, C2, W3): an exalted rate the core guard would clamp is never re-based (the
// pass fails closed both ways), a divine row outside its sanity bounds is refused, and the re-base's properties hold.
import { readFixture } from '@exile-workbench/config/testing';
import {
  LeagueIdSchema,
  NinjaExchangeOverviewSchema,
  NinjaPriceTableSchema,
  parseJson,
  type NinjaExchangeOverview,
  type NinjaPriceTable,
} from '@exile-workbench/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { checkAnswer } from './check-answer.ts';
import { derivePriceTable } from './derive.ts';
import { ee2Blob } from './ee2-blob.ts';
import { spliceNinjaPass } from './payload.ts';
import { exaltedPerDivineOf, exchangeInDivines } from './rebase.ts';
import { rebaseRefusal } from './rebase-guard.ts';

const FIXTURE = 'packages/pricing/src/ninja/fixtures/poe2-exchange-currency-exalted.json';
const SHA = 'e'.repeat(64);

const fixture = (): NinjaExchangeOverview => {
  const parsed = parseJson(readFixture(FIXTURE), NinjaExchangeOverviewSchema, 'fixture');
  if (!parsed.ok) {
    throw new Error('the fixture does not parse');
  }
  return parsed.value;
};

/** The exalted fixture with its divine row at `row` and `core.rates.divine` at `inverse` (absent when null). */
const quotedAt = (row: number, inverse: number | null = 1 / row): NinjaExchangeOverview => {
  const body = fixture();
  const rates = { chaos: 0.025, ...(inverse === null ? {} : { divine: inverse }) };
  return {
    ...body,
    core: { ...body.core, rates },
    lines: body.lines.map((line) => (line.id === 'divine' ? { ...line, primaryValue: row } : line)),
  };
};

const tableOf = (
  overview: NinjaExchangeOverview,
  history: readonly NinjaPriceTable[] = [],
): NinjaPriceTable =>
  derivePriceTable({
    bodies: [{ type: 'Currency', overview }],
    currencySha256: SHA,
    tradeTagToRefName: new Map(),
    history,
  });

/** Three earlier passes at 400 exalted per divine: enough points for the core guard (3). */
const historyAt400 = (): NinjaPriceTable[] => {
  const table = tableOf(quotedAt(400));
  return [table, table, table];
};

/** The recorded divine-quoted answer: 761.1 exalted per divine, its exalted line 0.001314 divines. */
const recordedDivine = (): NinjaExchangeOverview => {
  const parsed = parseJson(
    readFixture('packages/pricing/src/ninja/fixtures/poe2-exchange-currency.json'),
    NinjaExchangeOverviewSchema,
    'fixture',
  );
  if (!parsed.ok) {
    throw new Error('the fixture does not parse');
  }
  return parsed.value;
};

/** Constructed, not recorded: the recorded divine-quoted answer with its exalted rate replaced, its exalted line kept. */
const divineQuotedAt = (exalted: number): NinjaExchangeOverview => {
  const body = recordedDivine();
  return { ...body, core: { ...body.core, rates: { ...body.core?.rates, exalted } } };
};

/** The same with its exalted line removed. */
const noExaltedLineAt = (exalted: number): NinjaExchangeOverview => {
  const body = divineQuotedAt(exalted);
  return { ...body, lines: body.lines.filter((line) => line.id !== 'exalted') };
};

const refusalOf = (overview: NinjaExchangeOverview): string | null =>
  rebaseRefusal({ bodies: [{ type: 'Currency', overview }], history: historyAt400() })?.why ?? null;

describe('rebase guard', () => {
  it('C1: after three passes at 400, a divine row of 4500 (over 10x) is refused, not re-based at the raw rate', () => {
    expect(refusalOf(quotedAt(4500))).toBe(
      'poe.ninja quoted Currency in exalted at 4500 exalted per divine, outside 10x of its last 6 passes (bound 400): the pass is not re-based and not stored',
    );
    expect(() => tableOf(quotedAt(4500), historyAt400())).toThrow(/not re-based/);
    // The reviewer's repro (4000000) never reaches the guard: it is past the sanity bound (C2).
    expect(exaltedPerDivineOf(quotedAt(4_000_000))).toBeNull();
  });

  it('C1: a rate far BELOW history (30 after 400, under a tenth) is refused too: the core guard clamps downward', () => {
    expect(refusalOf(quotedAt(30))).toBe(
      'poe.ninja quoted Currency in exalted at 30 exalted per divine, outside 10x of its last 6 passes (bound 400): the pass is not re-based and not stored',
    );
    expect(() => tableOf(quotedAt(30), historyAt400())).toThrow(/not re-based/);
  });

  it('C1: a rate inside 10x of history re-bases at it; a divine-quoted pass the guard clamps is stored at the bound as before', () => {
    expect(refusalOf(quotedAt(500))).toBeNull();
    const table = tableOf(quotedAt(500), historyAt400());
    expect(table.exaltedPerDivine).toBe(500);
    expect(table.rebased?.exaltedPerDivine).toBe(500);
    expect(table.lines['Orb of Alchemy']?.divines).toBe(2 / 500);

    const recorded = parseJson(
      readFixture('packages/pricing/src/ninja/fixtures/poe2-exchange-currency.json'),
      NinjaExchangeOverviewSchema,
      'recorded',
    );
    if (!recorded.ok) {
      throw new Error('the recorded fixture does not parse');
    }
    const divineQuoted = { type: 'Currency', overview: recorded.value } as const;
    const lowHistory = historyAt400().map((t) => ({ ...t, exaltedPerDivine: 40 }));
    expect(rebaseRefusal({ bodies: [divineQuoted], history: lowHistory })).toBeNull();
    const guarded = derivePriceTable({
      bodies: [divineQuoted],
      currencySha256: SHA,
      tradeTagToRefName: new Map(),
      history: lowHistory,
    });
    expect(guarded.core?.exalted).toEqual({ raw: 761.1, bound: 40 });
  });

  it("C1: EE2's blob re-bases at the table's stored rate, never by re-reading the payload", () => {
    const overview = quotedAt(400);
    const table = tableOf(overview);
    const rebased = table.rebased;
    if (rebased === undefined) {
      throw new Error('the table is not re-based');
    }
    const payload = spliceNinjaPass({
      league: LeagueIdSchema.parse('Dawn of the Hunt'),
      firstDownloadMs: 1,
      overviews: [{ type: 'Currency', body: JSON.stringify(overview) }],
      missing: [],
    });
    const blob = ee2Blob({
      payload,
      table: { ...table, rebased: { ...rebased, exaltedPerDivine: 500 } },
    });
    const lines = parseJson(
      blob.ok ? blob.value : '',
      z.object({
        overviews: z.array(
          z.object({
            lines: z.array(z.looseObject({ name: z.string(), primaryValue: z.number() })),
          }),
        ),
      }),
      'blob',
    );
    const alch = lines.ok
      ? lines.value.overviews.flatMap((o) => o.lines).find((l) => l.name === 'Orb of Alchemy')
      : undefined;
    expect(alch?.primaryValue).toBe(2 / 500);
    // A payload quoted in exalted under a table that names no re-base is refused, never written raw.
    const plain = NinjaPriceTableSchema.parse(
      Object.fromEntries(Object.entries(table).filter(([key]) => key !== 'rebased')),
    );
    expect(ee2Blob({ payload, table: plain })).toEqual({ ok: false, error: { reason: 'no-rate' } });
  });

  it('C2: the divine row must be over 1, at most 1000000, and agree with core.rates.divine within 5 %', () => {
    for (const [row, inverse] of [
      [0.0025, 400],
      [1e-9, 1e9],
      [1, 1],
      [1e12, 1e-12],
      [1_000_001, 1 / 1_000_001],
      [400, null],
      [400, 0.003],
      [400, 1.06 / 400],
      [400, 0.94 / 400],
    ] as const) {
      expect(exaltedPerDivineOf(quotedAt(row, inverse))).toBeNull();
    }
    expect(exaltedPerDivineOf(quotedAt(400, 1.04 / 400))).toBe(400);
    expect(exaltedPerDivineOf(quotedAt(1_000_000))).toBe(1_000_000);
    expect(
      checkAnswer('Currency', { status: 200, body: JSON.stringify(quotedAt(0.0025, 400)) }),
    ).toEqual({ ok: false, error: { kind: 'no-rate', rate: 'divine' } });
  });

  it('a divine-quoted Currency re-bases only at a core.rates.exalted over 1 and at most 1000000, never at its inverse (AC17)', () => {
    for (const refused of [1 / 761.1, 1, 1_000_001]) {
      expect(exaltedPerDivineOf(divineQuotedAt(refused))).toBeNull();
      expect(
        checkAnswer('Currency', { status: 200, body: JSON.stringify(divineQuotedAt(refused)) }),
      ).toEqual({ ok: false, error: { kind: 'no-rate', rate: 'exalted' } });
    }
    expect(exaltedPerDivineOf(divineQuotedAt(761.1))).toBe(761.1);
    expect(exaltedPerDivineOf(noExaltedLineAt(1_000_000))).toBe(1_000_000);
  });

  it('review W1: a divine-quoted exalted rate must agree with its own exalted line within 5 %; with no exalted line it is read as given (AC17)', () => {
    expect(recordedDivine().lines.find((line) => line.id === 'exalted')?.primaryValue).toBeCloseTo(
      1 / 761.1,
      6,
    );
    expect(exaltedPerDivineOf(recordedDivine())).toBe(761.1);
    expect(exaltedPerDivineOf(divineQuotedAt(7611))).toBeNull();
    expect(
      checkAnswer('Currency', { status: 200, body: JSON.stringify(divineQuotedAt(7611)) }),
    ).toEqual({
      ok: false,
      error: { kind: 'no-rate', rate: 'exalted' },
    });
    expect(exaltedPerDivineOf(noExaltedLineAt(7611))).toBe(7611);
  });
  it('W3: divines x the rate is the exalted price, the chaos value does not depend on the rate, and a rate <= 1 or not finite is refused', () => {
    const rate = fc.double({ min: 1.000001, max: 1e6, noNaN: true, noDefaultInfinity: true });
    const price = fc.double({ min: 1e-6, max: 1e7, noNaN: true, noDefaultInfinity: true });
    const chaosPerExalted = fc.double({
      min: 1e-6,
      max: 1e3,
      noNaN: true,
      noDefaultInfinity: true,
    });
    fc.assert(
      fc.property(rate, price, chaosPerExalted, (e, p, c) => {
        const body: NinjaExchangeOverview = {
          core: { primary: 'exalted', rates: { chaos: c, divine: 1 / e } },
          lines: [{ id: 'x', primaryValue: p }],
          items: [{ id: 'x', name: 'X' }],
        };
        const rebased = exchangeInDivines(body, e);
        const divines = rebased.lines[0]?.primaryValue ?? Number.NaN;
        const divineChaos = rebased.core?.rates?.['chaos'] ?? Number.NaN;
        expect(Math.abs(divines * e - p) / p).toBeLessThan(1e-12);
        expect(Math.abs(divines * divineChaos - p * c) / (p * c)).toBeLessThan(1e-12);
      }),
    );
    const refused = fc.oneof(
      fc.double({ min: -1e6, max: 1, noNaN: true, noDefaultInfinity: true }),
      fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY),
    );
    fc.assert(
      fc.property(refused, (r) => {
        expect(exaltedPerDivineOf(quotedAt(r, 1 / r))).toBeNull();
      }),
    );
  });
});
