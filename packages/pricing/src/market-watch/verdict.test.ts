// @layer unit. The old reprice rules over the newest run, the ask's own currency.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { readFixture } from '@exile-workbench/config/testing';
import { ChaosSchema, parseJson } from '@exile-workbench/contracts';
import { repriceVerdict, verdictOf, type VerdictRun } from './verdict.ts';

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;

const CaseSchema = z.object({
  name: z.string(),
  input: z.object({
    // The old generator writes a non-finite ask as the string Infinity.
    askChaos: z.union([z.number(), z.literal('Infinity').transform(() => Infinity)]).nullable(),
    band: z.object({ low: z.number(), high: z.number() }).nullable(),
    status: z.enum(['ok', 'insufficient_data']),
    populationSwap: z.object({ droppedText: z.string(), ratio: z.number() }).nullable(),
    droppedMods: z.array(z.string()).nullable().optional(),
    strictAnchor: z
      .object({ applied: z.boolean(), asks: z.array(z.number()) })
      .nullable()
      .optional(),
    unsoldHours: z.number().nullable().optional(),
  }),
  expected: z.object({
    action: z.string(),
    reason: z.string().optional(),
    target: z.number().optional(),
  }),
});
const FixtureSchema = z.object({ trashMaxChaos: z.number(), cases: z.array(CaseSchema) });

const fixture = (): z.infer<typeof FixtureSchema> => {
  const parsed = parseJson(
    readFixture('packages/pricing/src/market-watch/fixtures/reprice.json'),
    FixtureSchema,
    'reprice.json',
  );
  if (!parsed.ok) {
    throw new Error(`reprice.json does not parse: ${JSON.stringify(parsed.error)}`);
  }
  return parsed.value;
};

const c = (chaos: number) => ChaosSchema.parse(chaos);

const run = (over: Partial<VerdictRun>): VerdictRun => ({
  game: 'poe2',
  status: 'ok',
  price: { amount: c(21), currency: 'chaos' },
  band: { low: c(21), high: c(35) },
  populationSwap: null,
  droppedMods: [],
  strictAnchor: null,
  rates: { divine: c(700), exalted: c(7) },
  ...over,
});

describe('reprice verdict', () => {
  it('each case of reprice.json answers its action, reason and target, an applied anchor on 2 stranger asks answers thin with no target, and an ask under the low for 48 h answers unsold with no target', () => {
    const { trashMaxChaos, cases } = fixture();
    expect(cases.length).toBeGreaterThan(30);
    for (const c of cases) {
      const got = verdictOf({
        ask: c.input.askChaos,
        unit: 'chaos',
        band: c.input.band === null ? null : { price: c.input.band.low, ...c.input.band },
        trashMax: trashMaxChaos,
        status: c.input.status,
        populationSwap: c.input.populationSwap,
        droppedMods: c.input.droppedMods ?? null,
        strictAnchor: c.input.strictAnchor ?? null,
        unsoldHours: c.input.unsoldHours ?? null,
      });
      expect(got, c.name).toEqual({
        action: c.expected.action,
        reason: c.expected.reason ?? '',
        target:
          c.expected.target === undefined ? null : { amount: c.expected.target, currency: 'chaos' },
      });
    }

    const anchored = run({
      strictAnchor: {
        rung: 0,
        total: 2,
        asks: [c(30), c(40)],
        ownAsks: [],
        applied: true,
        relaxedLow: null,
        separatedBy: [],
      },
    });
    const thin = repriceVerdict({
      run: anchored,
      ask: { amount: 1, currency: 'exalted' },
      underLowSinceMs: null,
      nowMs: NOW,
    });
    expect([thin.action, thin.target]).toEqual(['thin', null]);

    const unsold = repriceVerdict({
      run: run({}),
      ask: { amount: 2, currency: 'exalted' },
      underLowSinceMs: NOW - 48 * HOUR,
      nowMs: NOW,
    });
    expect([unsold.action, unsold.target]).toEqual(['unsold', null]);
  });

  it('a band priced on lower rolls says nothing of an ask over, in or under it, and names the line and the roll', () => {
    const lowerRolls = [{ text: '+2 to Level of all Comet Skills', min: 1 }];
    const asks = [30, 4, 1];
    const verdictsOf = (over: Partial<VerdictRun>) =>
      asks.map((amount) =>
        repriceVerdict({
          run: run(over),
          ask: { amount, currency: 'exalted' },
          underLowSinceMs: NOW - 72 * HOUR,
          nowMs: NOW,
        }),
      );
    expect(verdictsOf({}).map(({ action }) => action)).toEqual(['overpriced', 'ok', 'unsold']);
    expect(verdictsOf({ lowerRolls })).toEqual(
      asks.map(() => ({
        action: 'silent',
        reason:
          'the estimate counted lower rolls too: +2 to Level of all Comet Skills from 1 — items with your roll can cost far more',
        target: null,
      })),
    );
    // With no band there is no estimate to speak of: the old reason stands.
    expect(verdictsOf({ lowerRolls, status: 'no-market', price: null, band: null })).toEqual(
      verdictsOf({ status: 'no-market', price: null, band: null }),
    );
  });

  it('an ask of 2 exalted on a band of 3 to 5 exalted priced in chaos at the run exalted rate is underpriced with target 3 exalted', () => {
    // 1 exalted = 7 chaos: the band 21 to 35 chaos is 3 to 5 exalted.
    expect(
      repriceVerdict({
        run: run({}),
        ask: { amount: 2, currency: 'exalted' },
        underLowSinceMs: null,
        nowMs: NOW,
      }),
    ).toEqual({ action: 'underpriced', reason: '', target: { amount: 3, currency: 'exalted' } });
    // A currency the rates cannot read is an unreadable ask, and a run-less listing is silent.
    expect(
      repriceVerdict({
        run: run({}),
        ask: { amount: 2, currency: 'mirror' },
        underLowSinceMs: null,
        nowMs: NOW,
      }).action,
    ).toBe('silent');
    expect(
      repriceVerdict({
        run: null,
        ask: { amount: 2, currency: 'exalted' },
        underLowSinceMs: null,
        nowMs: NOW,
      }).action,
    ).toBe('silent');
  });

  it('a PoE2 ask of 10 exalted on a band of 13.75 to 27.5 exalted is underpriced, never trash: the 2 chaos trash bound is PoE1 only, and a PoE2 chaos is ~71 exalted', () => {
    // The live Hub row (Wrath Whorl Sapphire Ring, 19.12.2026): 1 exalted = 0.014019 chaos, so 2 chaos = 142.7 exalted.
    const exalted = 0.014019182761792143;
    const live = run({
      rates: { divine: c(10.67), exalted: c(exalted) },
      price: { amount: c(13.75 * exalted), currency: 'chaos' },
      band: { low: c(13.75 * exalted), high: c(27.5 * exalted) },
    });
    const got = repriceVerdict({
      run: live,
      ask: { amount: 10, currency: 'exalted' },
      underLowSinceMs: null,
      nowMs: NOW,
    });
    expect([got.action, got.reason, got.target?.currency]).toEqual(['underpriced', '', 'exalted']);
    expect(got.target?.amount).toBeCloseTo(13.75, 9);
  });

  it("a price under the band's low is the target of an ask over the band and under the price, and an ask from the price up to the band's high is ok", () => {
    // 1 exalted = 7 chaos: the price is 2 exalted, the band 3 to 5.
    const verdictAt = (amount: number, sinceMs: number | null = null) =>
      repriceVerdict({
        run: run({ price: { amount: c(14), currency: 'chaos' } }),
        ask: { amount, currency: 'exalted' },
        underLowSinceMs: sinceMs,
        nowMs: NOW,
      });
    const target = { amount: 2, currency: 'exalted' };
    expect(verdictAt(6)).toEqual({ action: 'overpriced', reason: '', target });
    expect([verdictAt(2.5).action, verdictAt(2).action]).toEqual(['ok', 'ok']);
    expect(verdictAt(1)).toEqual({ action: 'underpriced', reason: '', target });
    expect(verdictAt(1, NOW - 49 * HOUR).reason).toBe(
      'unsold for 2d 1h at or under the price (2ex) — the market did not take it there; no raise advised',
    );
  });

  it('eight identical asks that set no price are named as such, never as too few comparables', () => {
    const anchored = run({
      status: 'insufficient_data',
      price: null,
      band: null,
      strictAnchor: {
        rung: 0,
        total: 8,
        asks: Array.from({ length: 8 }, () => c(97)),
        ownAsks: [],
        applied: true,
        relaxedLow: c(1),
        separatedBy: [],
      },
    });
    const got = repriceVerdict({
      run: anchored,
      ask: { amount: 1, currency: 'exalted' },
      underLowSinceMs: null,
      nowMs: NOW,
    });
    expect(got).toEqual({
      action: 'silent',
      reason:
        '8 identical items ask at least twice what similar ones cost — no price to hold yours against',
      target: null,
    });
  });

  it('a PoE1 band low of 1.5 chaos is still trash: the market clears it at a chaos', () => {
    const poe1 = repriceVerdict({
      run: run({
        game: 'poe1',
        rates: { divine: c(200) },
        price: { amount: c(1.5), currency: 'chaos' },
        band: { low: c(1.5), high: c(3) },
      }),
      ask: { amount: 1, currency: 'chaos' },
      underLowSinceMs: null,
      nowMs: NOW,
    });
    expect(poe1.reason).toBe('the market clears this at a chaos — not worth relisting');
  });
});
