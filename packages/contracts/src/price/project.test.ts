// @layer unit. S1 R14, AC14: toPriceAnswer copies run-ring into ringExalted and replayed, and 1000 generated runs into a valid PriceAnswer.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { PAGE_PRICE_FILE } from '../../fixtures/price-request.cases.ts';
import { RUN_RING } from '../../fixtures/price-run.cases.ts';
import { generateValidRuns } from '../../fixtures/run-generator.ts';
import { parseJson } from '../common/parse.ts';
import { parseJsonText } from '../json.ts';
import { AgentPriceItemAnswerPartialSchema } from '../agent/price.ts';
import { parsePriceAnswer, type PriceAnswer } from './answer.ts';
import { toPriceAnswer, type PriceAnswerContext } from './project.ts';
import { parsePriceRun, type PriceRun } from './run.ts';
import type { Shown } from './shared.ts';

const pageSchema = z.looseObject({
  cases: z.record(z.string(), z.looseObject({ response: z.unknown() })),
});

const ringRun = (): PriceRun => {
  const json = parseJsonText(readFixture(RUN_RING));
  const parsed = json.ok ? parsePriceRun(json.value) : null;
  if (parsed === null || !parsed.ok) {
    throw new Error(`${RUN_RING} does not parse`);
  }
  return parsed.value;
};

const pageAnswer = (label: string): PriceAnswer => {
  const page = parseJson(readFixture(PAGE_PRICE_FILE), pageSchema, 'PagePriceCases');
  const parsed = page.ok ? parsePriceAnswer(page.value.cases[label]?.response) : null;
  if (parsed === null || !parsed.ok) {
    throw new Error(`${label} does not parse as PriceAnswer`);
  }
  return parsed.value;
};

const same = (a: unknown, b: unknown): boolean =>
  Object.is(a, b) || JSON.stringify(a) === JSON.stringify(b);

// The members toPriceAnswer copies from the run unchanged (R14); floor, spend and the ctx members are checked apart.
const COPIED = [
  'league',
  'game',
  'status',
  'price',
  'divine',
  'rates',
  'ratesFrom',
  'basis',
  'band',
  'comparables',
  'queryId',
  'rung',
  'form',
  'warnings',
  'stack',
  'thin',
  'unidentified',
  'uniqueCandidates',
] as const;

// A chaos-unit stand-in for S4's showPrice: enough to build a ctx the answer rules accept.
const chaosShown = (run: PriceRun): Shown => ({
  unit: 'chaos',
  price: run.price === null ? null : run.price.amount,
  band: run.band,
  info:
    run.status === 'no-market' || run.info === null
      ? null
      : {
          low: run.info.low,
          high: run.info.high,
          reason: run.info.reason,
          ...(run.info.asks === undefined
            ? {}
            : { unit: 'chaos' as const, asks: run.info.asks.map((ask) => ask.chaos) }),
        },
});

const mismatches = (run: PriceRun, answer: PriceAnswer, ctx: PriceAnswerContext): string[] => {
  const wrong: string[] = COPIED.filter(
    (key) => Object.hasOwn(run, key) !== Object.hasOwn(answer, key) || !same(answer[key], run[key]),
  );
  const floor = run.floor === null ? null : { low: run.floor.low, high: run.floor.high };
  if (!same(answer.floor, floor)) {
    wrong.push('floor');
  }
  const spend = ctx.cached ? { searches: 0, fetches: 0 } : run.spend;
  if (answer.spend.searches !== spend.searches || answer.spend.fetches !== spend.fetches) {
    wrong.push('spend');
  }
  if (
    answer.cached !== ctx.cached ||
    answer.ageMinutes !== ctx.ageMinutes ||
    answer.shown !== ctx.shown
  ) {
    wrong.push('ctx');
  }
  return wrong;
};

// S21 R5: the facts toPriceAnswer derives from the run, written out from its members.
const factsOf = (run: PriceRun): PriceAnswer['facts'] => ({
  droppedMods: run.droppedMods,
  loweredMins: run.loweredMins,
  soften: run.soften === null ? null : { path: run.soften.path, factor: run.soften.factor },
  relaxedIdentity: run.relaxedIdentity,
  medianAgeDays: run.medianAgeDays,
  freshCount: run.freshCount,
  stale: run.stale,
  priceFixing: run.priceFixing,
  populationSwap:
    run.populationSwap === null
      ? null
      : {
          ...run.populationSwap,
          total: run.steps.find((step) => step.kind === 'swap-refused')?.total ?? null,
        },
});

// The S21 members toPriceAnswer adds beside the S1 ones.
const S21_MEMBERS: readonly string[] = ['facts', 'marketAsks', 'steps', 'cachedFrom'] as const;
const withoutS21 = (answer: PriceAnswer): Readonly<Record<string, unknown>> =>
  Object.fromEntries(Object.entries(answer).filter(([key]) => !S21_MEMBERS.includes(key)));

describe('toPriceAnswer', () => {
  it('copies facts and steps from the run, cachedFrom only when cached, refuses cachedFrom on an uncached answer, and leaves the agent answer snapshot unchanged', () => {
    const run = {
      ...ringRun(),
      soften: { path: 'explicit.stat_1', factor: 0.9, step: 2 },
      populationSwap: { droppedText: '+12% to Fire Resistance', ratio: 3.5 },
      steps: [
        ...ringRun().steps,
        {
          index: ringRun().steps.length + 1,
          kind: 'swap-refused',
          mods: 2,
          total: 37,
          dropped: null,
          softened: null,
          factor: null,
          verdict: null,
        },
      ],
    };
    const shown = pageAnswer('ringExalted').shown;

    const fresh = toPriceAnswer(run, { cached: false, ageMinutes: 0, shown, cachedFrom: 'quick' });
    expect(fresh.facts).toEqual(factsOf(run));
    expect(fresh.facts?.populationSwap?.total).toBe(37);
    expect(fresh.facts?.soften).toEqual({ path: 'explicit.stat_1', factor: 0.9 });
    expect(fresh.steps).toEqual(run.steps);
    expect(fresh.marketAsks).toBe(run.marketAsks);
    const unasked = toPriceAnswer(
      { ...run, marketAsks: null },
      { cached: false, ageMinutes: 0, shown },
    );
    expect(Object.hasOwn(unasked, 'marketAsks')).toBe(false);
    expect(Object.hasOwn(fresh, 'cachedFrom')).toBe(false);
    expect(parsePriceAnswer(fresh).ok).toBe(true);

    const cached = toPriceAnswer(run, { cached: true, ageMinutes: 5, shown, cachedFrom: 'quick' });
    expect(cached.cachedFrom).toBe('quick');
    expect(cached.facts).toEqual(fresh.facts);
    expect(parsePriceAnswer(cached).ok).toBe(true);
    const unnamed = toPriceAnswer(run, { cached: true, ageMinutes: 5, shown });
    expect(Object.hasOwn(unnamed, 'cachedFrom')).toBe(false);

    const refused = parsePriceAnswer({ ...fresh, cachedFrom: 'quick' });
    expect(refused.ok ? [] : refused.error.issues.map((issue) => issue.path.join('.'))).toEqual([
      'cachedFrom',
    ]);
    const plain = toPriceAnswer(ringRun(), { cached: false, ageMinutes: 0, shown });
    expect(plain.facts?.populationSwap).toBeNull();
    expect(withoutS21(plain)).toStrictEqual(pageAnswer('ringExalted'));
    const agent = AgentPriceItemAnswerPartialSchema.safeParse({ facts: plain.facts });
    expect(agent.success).toBe(false);
  });

  it("run-ring with ringExalted's shown equals ringExalted, cached with 30 minutes equals replayed, and 1000 generated runs share every member and parse as PriceAnswer", () => {
    const ringExalted = pageAnswer('ringExalted');
    expect(
      withoutS21(
        toPriceAnswer(ringRun(), { cached: false, ageMinutes: 0, shown: ringExalted.shown }),
      ),
    ).toStrictEqual(ringExalted);
    const replayed = pageAnswer('replayed');
    const replay = toPriceAnswer(ringRun(), {
      cached: true,
      ageMinutes: 30,
      shown: replayed.shown,
    });
    expect(withoutS21(replay)).toStrictEqual(replayed);
    expect(replay.spend).toEqual({ searches: 0, fetches: 0 });

    const runs = generateValidRuns(20261026, 1000);
    expect(runs).toHaveLength(1000);
    expect(new Set(runs.map((run) => `${run.status}/${String(run.basis)}`)).size).toBe(5);
    const failures = runs.flatMap((run, index) => {
      const cached = index % 2 === 1;
      const ctx = { cached, ageMinutes: cached ? index % 2880 : 0, shown: chaosShown(run) };
      const answer = toPriceAnswer(run, ctx);
      const parsed = parsePriceAnswer(answer);
      const wrong = mismatches(run, answer, ctx);
      return parsed.ok && wrong.length === 0
        ? []
        : [{ index, wrong, issues: parsed.ok ? [] : parsed.error.issues }];
    });
    expect(failures).toEqual([]);
  });
});
