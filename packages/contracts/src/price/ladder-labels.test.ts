// @layer unit. S23 AC26, AC27 (R31-R33): the soften and refused-market labels read S21's facts, `total` the
// swap-refused step's, never a change of price or band.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { PAGE_ANSWER_CASES } from '../../fixtures/price-answer.cases.ts';
import { PAGE_PRICE_FILE } from '../../fixtures/price-request.cases.ts';
import { RUN_RING } from '../../fixtures/price-run.cases.ts';
import { parseJson } from '../common/parse.ts';
import { parseJsonText } from '../json.ts';
import { parsePriceAnswer } from './answer.ts';
import { toPriceAnswer } from './project.ts';
import { parsePriceRun, type PriceRun, type PriceStep } from './run.ts';

const ringRun = (): PriceRun => {
  const json = parseJsonText(readFixture(RUN_RING));
  const parsed = json.ok ? parsePriceRun(json.value) : null;
  if (parsed === null || !parsed.ok) {
    throw new Error(`${RUN_RING} does not parse`);
  }
  return parsed.value;
};

/** The shape of one recorded check: a drop of one stat that took the market from 1 to 58, refused. */
const refusedSwapRun = (run: PriceRun): PriceRun => {
  const refused: PriceStep = {
    index: run.steps.length + 1,
    kind: 'swap-refused',
    mods: 2,
    total: 58,
    dropped: ['+# to maximum Life'],
    softened: null,
    factor: null,
    verdict: null,
  };
  return {
    ...run,
    populationSwap: { droppedText: '+# to maximum Life', ratio: 58 },
    steps: [...run.steps, refused],
  };
};

const SHOWN = { unit: 'chaos', price: 3, band: null, info: null } as const;

const fresh = (run: PriceRun) => toPriceAnswer(run, { cached: false, ageMinutes: 0, shown: SHOWN });

describe('ladder labels', () => {
  it('a run softened 0.5 on the empty path projects facts.soften with factor 0.5 and its path string unchanged', () => {
    const run = { ...ringRun(), soften: { path: 'empty', factor: 0.5, step: 2 } };
    expect(fresh(run).facts?.soften).toEqual({ path: 'empty', factor: 0.5 });
  });

  it('a refused swap of 1 to 58 projects facts.populationSwap with its dropped text, ratio 58 and total 58', () => {
    const answer = fresh(refusedSwapRun(ringRun()));
    expect(answer.facts?.populationSwap).toEqual({
      droppedText: '+# to maximum Life',
      ratio: 58,
      total: 58,
    });
  });

  it('price and band equal the run with a refused swap', () => {
    const base = ringRun();
    const answer = fresh(refusedSwapRun(base));
    expect([answer.price, answer.band]).toEqual([base.price, base.band]);
  });

  it('a run with neither carries facts.soften and facts.populationSwap null', () => {
    const run = { ...ringRun(), soften: null, populationSwap: null };
    const { facts } = fresh(run);
    expect([facts?.soften, facts?.populationSwap]).toEqual([null, null]);
  });
});

const pageSchema = z.looseObject({
  cases: z.record(z.string(), z.looseObject({ response: z.unknown() })),
});

describe('ladder labels fixtures', () => {
  it('every PoE2 answer fixture parses, and one that carries a refused market carries its total', () => {
    const page = parseJson(readFixture(PAGE_PRICE_FILE), pageSchema, 'PagePriceCases');
    expect(page.ok).toBe(true);
    const swaps = PAGE_ANSWER_CASES.map((label) => {
      const parsed = parsePriceAnswer(page.ok ? page.value.cases[label]?.response : null);
      return { label, ok: parsed.ok, swap: parsed.ok ? parsed.value.facts?.populationSwap : null };
    });
    expect(swaps.filter((row) => !row.ok)).toEqual([]);
    expect(
      swaps.filter((row) => row.swap !== undefined && row.swap !== null && !('total' in row.swap)),
    ).toEqual([]);
  });

  it('a cached re-render carries the same facts.populationSwap as its run', () => {
    const run = refusedSwapRun(ringRun());
    const cached = toPriceAnswer(run, {
      cached: true,
      ageMinutes: 5,
      shown: SHOWN,
    });
    expect(cached.facts?.populationSwap).toEqual(fresh(run).facts?.populationSwap);
  });
});
