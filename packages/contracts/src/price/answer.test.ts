// @layer unit. S1 R13, R16, AC13, AC16: every page case parses as PriceAnswer with exactly shape's members, and each broken rule fails at its path.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { runCase } from '../../fixtures/mutate.ts';
import {
  ANSWER_R16_ROWS,
  ANSWER_REQUIRED_MEMBERS,
  PAGE_ANSWER_CASES,
  priceAnswerCases,
} from '../../fixtures/price-answer.cases.ts';
import { PAGE_PRICE_FILE } from '../../fixtures/price-request.cases.ts';
import { AgentPriceItemAnswerPartialSchema } from '../agent/price.ts';
import { parseJson } from '../common/parse.ts';
import { parsePriceAnswer } from './answer.ts';

type Members = Readonly<Record<string, unknown>>;

const pageSchema = z.looseObject({
  shape: z.record(z.string(), z.boolean()),
  cases: z.record(z.string(), z.looseObject({ response: z.record(z.string(), z.unknown()) })),
});

const readPage = (): z.infer<typeof pageSchema> => {
  const page = parseJson(readFixture(PAGE_PRICE_FILE), pageSchema, 'PagePriceCases');
  if (!page.ok) {
    throw new Error(`${PAGE_PRICE_FILE} holds no shape or cases`);
  }
  return page.value;
};

const responseOf = (label: string): Members => {
  const found = readPage().cases[label]?.response;
  if (found === undefined) {
    throw new Error(`no case ${label}`);
  }
  return found;
};

const shownOf = (response: Members): Members => {
  const { shown } = response;
  return typeof shown === 'object' && shown !== null ? { ...shown } : {};
};

const issuePaths = (value: unknown): string[] => {
  const parsed = parsePriceAnswer(value);
  return parsed.ok ? [] : parsed.error.issues.map((issue) => issue.path.join('.'));
};

// The `false` members of shape and the one case that carries each (AC13).
const OPTIONAL_ON: Readonly<Record<string, readonly string[]>> = {
  thinExchange: ['thin'],
  currencyStack: ['stack'],
} as const;

describe('candidate prices', () => {
  const DREAM = { name: 'Dream Fragments', amount: 0.1, unit: 'divine' } as const;
  const priced = (candidatePrices: unknown): Members => ({
    ...responseOf('noMarket'),
    uniqueCandidates: ['Dream Fragments', 'Polcirkeln', 'Whisper of the Brotherhood'],
    candidatePrices,
  });

  it('candidatePrices prices some of the uniqueCandidates, each once and strictly, and never stands without them', () => {
    const from = { name: 'Polcirkeln', amount: 1.1, unit: 'exalted', from: true };
    expect(issuePaths(priced([DREAM, from]))).toEqual([]);

    expect(issuePaths({ ...responseOf('noMarket'), candidatePrices: [DREAM] })).toEqual([
      'candidatePrices.0.name',
    ]);
    expect(issuePaths(priced([DREAM, { ...DREAM, name: 'Ventor' }]))).toEqual([
      'candidatePrices.1.name',
    ]);
    expect(issuePaths(priced([DREAM, DREAM]))).toEqual(['candidatePrices.1.name']);
    expect(issuePaths(priced([]))).toEqual(['candidatePrices']);
    expect(issuePaths(priced([{ ...DREAM, amount: -1 }]))).toEqual(['candidatePrices.0.amount']);
    expect(issuePaths(priced([{ ...DREAM, chaos: 3 }]))).toEqual(['candidatePrices.0.chaos']);
  });
});

describe('the asks of too few similar items', () => {
  const ASKS = [
    { amount: 22, currency: 'exalted' },
    { amount: 2, currency: 'chaos' },
  ] as const;

  it('fewAsks holds two asks or more, strictly, only on insufficient_data that names no other asks, and never on the agent answer', () => {
    const ring = responseOf('ringExalted');
    const few = {
      ...ring,
      ...{ status: 'insufficient_data', price: null, divine: null, basis: null, band: null },
      warnings: ['too few similar items: 2 for sale, a price needs at least 5'],
      shown: { unit: 'exalted', price: null, band: null, info: null },
      fewAsks: ASKS,
    };
    expect(issuePaths(few)).toEqual([]);
    const named = { ...ASKS[0], name: 'Exalted Orb' };
    expect(issuePaths({ ...few, fewAsks: [named, ASKS[1]] })).toEqual([]);

    expect(issuePaths({ ...few, fewAsks: ASKS.slice(1) })).toEqual(['fewAsks']);
    expect(issuePaths({ ...few, fewAsks: [{ ...ASKS[0], chaos: 3 }, ASKS[1]] })).toEqual([
      'fewAsks.0.chaos',
    ]);
    expect(issuePaths({ ...ring, fewAsks: ASKS })).toEqual(['fewAsks']);
    expect(issuePaths({ ...responseOf('thinAnchor'), fewAsks: ASKS })).toEqual(['fewAsks']);
    expect(AgentPriceItemAnswerPartialSchema.safeParse({ warnings: [] }).success).toBe(true);
    expect(AgentPriceItemAnswerPartialSchema.safeParse({ fewAsks: ASKS }).success).toBe(false);
  });
});

describe('price answer', () => {
  it('every page-price-item-poe2 case passes, its member set equals shape, and deleting a true member or spend.searches 15 fails at that path', () => {
    const page = readPage();
    expect(Object.keys(page.cases)).toEqual([...PAGE_ANSWER_CASES]);
    const trueKeys = Object.keys(page.shape).filter((key) => page.shape[key] === true);
    const falseKeys = Object.keys(page.shape).filter((key) => page.shape[key] === false);
    expect(trueKeys).toEqual([...ANSWER_REQUIRED_MEMBERS]);
    expect(new Set(falseKeys)).toEqual(new Set(['stack', 'thin']));

    for (const [label, { response }] of Object.entries(page.cases)) {
      const keys = Object.keys(response);
      expect(
        trueKeys.filter((key) => !keys.includes(key)),
        label,
      ).toEqual([]);
      expect(
        keys.filter((key) => !trueKeys.includes(key)),
        label,
      ).toEqual(OPTIONAL_ON[label] ?? []);
      expect(issuePaths(response), label).toEqual([]);
    }

    const rows = priceAnswerCases.flatMap(runCase);
    expect(rows.filter((row) => !row.passed)).toEqual([]);
    expect(rows.filter((row) => row.row === 'fixture')).toHaveLength(13);
    expect(rows.map((row) => row.label)).toEqual(
      expect.arrayContaining([
        ...ANSWER_REQUIRED_MEMBERS.map((member) => `delete ${member}`),
        'spend.searches 15',
      ]),
    );
    expect(issuePaths({ ...responseOf('ringExalted'), extra: 1 })).toEqual(['extra']);
  });

  it('replayed with searches 1, ringChaos aged 5 uncached, ringExalted with thin, an inverted band and a partial answer with trash fail while currencyStack and thinExchange pass', () => {
    expect(issuePaths(responseOf('currencyStack'))).toEqual([]);
    expect(issuePaths(responseOf('thinExchange'))).toEqual([]);

    const [answerCase] = priceAnswerCases;
    if (answerCase === undefined) {
      throw new Error('no PriceAnswer case');
    }
    const rows = runCase({ ...answerCase, mutations: ANSWER_R16_ROWS });
    expect(rows.filter((row) => !row.passed)).toEqual([]);
    expect(rows.filter((row) => row.row === 'mutation').map((row) => row.label)).toEqual([
      'replayed with spend.searches 1',
      'ringChaos aged 5 uncached',
      'ringExalted with thin',
      'ringDivine with band.low above band.high',
      'a partial ringExalted with trash',
    ]);
    // Each of the two alone is an answer.
    for (const mark of ['partial', 'trash']) {
      expect(issuePaths({ ...responseOf('ringExalted'), [mark]: true }), mark).toEqual([]);
    }

    // The answer-only rules, each at its own path.
    expect(issuePaths({ ...responseOf('replayed'), spend: { searches: 0, fetches: 2 } })).toEqual([
      'spend.fetches',
    ]);
    expect(issuePaths({ ...responseOf('ringChaos'), ageMinutes: 5 })).toEqual(['ageMinutes']);
    const exalted = responseOf('ringExalted');
    const shown = shownOf(exalted);
    expect(issuePaths({ ...exalted, shown: { ...shown, price: null } })).toEqual(['shown.price']);
    expect(issuePaths({ ...exalted, shown: { ...shown, band: { low: 41, high: 40 } } })).toEqual([
      'shown.band',
    ]);
    const stale = responseOf('staleBand');
    const staleInfo = { low: 41, high: 40, reason: 'r' };
    expect(issuePaths({ ...stale, shown: { ...shownOf(stale), info: staleInfo } })).toEqual([
      'shown.info',
    ]);
    // D-173: a thin anchor's shown.info names its identical asks in the shown unit, at least one.
    const thin = responseOf('thinAnchor');
    const thinInfo = { low: 8.8, high: 10, unit: 'exalted', reason: 'r', asks: [40, 44] };
    expect(shownOf(thin)['info']).toMatchObject({ unit: 'exalted', asks: thinInfo.asks });
    expect(issuePaths({ ...thin, shown: { ...shownOf(thin), info: thinInfo } })).toEqual([]);
    expect(
      issuePaths({ ...thin, shown: { ...shownOf(thin), info: { ...thinInfo, asks: [] } } }),
    ).toEqual(['shown.info.asks']);
    // The similar band's own unit comes with the asks, and only with them.
    const noUnit = { low: 8.8, high: 10, reason: 'r', asks: [40, 44] };
    expect(issuePaths({ ...thin, shown: { ...shownOf(thin), info: noUnit } })).toEqual([
      'shown.info.unit',
    ]);
    const noAsks = { low: 8.8, high: 10, unit: 'exalted', reason: 'r' };
    expect(issuePaths({ ...thin, shown: { ...shownOf(thin), info: noAsks } })).toEqual([
      'shown.info.unit',
    ]);
    const noMarket = responseOf('noMarket');
    const noMarketInfo = { low: 1, high: 1, reason: 'r' };
    expect(
      issuePaths({ ...noMarket, shown: { ...shownOf(noMarket), info: noMarketInfo } }),
    ).toEqual(['shown.info']);
    expect(issuePaths({ ...noMarket, shown: { ...shownOf(noMarket), price: 1 } })).toEqual([
      'shown.price',
    ]);
  });
});
