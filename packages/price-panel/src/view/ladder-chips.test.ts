// @layer unit. S24 R28, AC23 (X88): the chip table's two ladder rows, soften with its factor and refused with the
// swap-refused step's total, the rolls row standing aside beside a soften chip, every other row as before.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson, PriceAnswerSchema, type PriceAnswer } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { chipsOf } from './chips.ts';

const PAGE = 'packages/contracts/fixtures/price/page-price-item-poe2.json';

const ringAnswer = (): PriceAnswer => {
  const read = parseJson(readFixture(PAGE), z.unknown(), 'page');
  const page: unknown = read.ok ? read.value : null;
  const response: unknown = Reflect.get(Object(Reflect.get(Object(page), 'cases')), 'ringExalted');
  const parsed = parseJson(
    JSON.stringify(Reflect.get(Object(response), 'response')),
    PriceAnswerSchema,
    'PriceAnswer',
  );
  if (!parsed.ok) {
    throw new Error('ringExalted is no PriceAnswer');
  }
  return parsed.value;
};

const DROPPED = 'Adds # to # Lightning Damage to Attacks';
const FACTS = {
  droppedMods: [],
  loweredMins: true,
  soften: null,
  relaxedIdentity: [],
  medianAgeDays: null,
  freshCount: 0,
  stale: false,
  priceFixing: false,
  populationSwap: null,
} as const;

const withFacts = (facts: Partial<PriceAnswer['facts'] & object>): PriceAnswer => ({
  ...ringAnswer(),
  facts: { ...FACTS, ...facts },
});

const ladderChips = (answer: PriceAnswer) =>
  chipsOf('ok', answer, null).filter((c) => c.id !== 'view');

describe('X88 chips', () => {
  it('soften factor 0.5 reads rolls up to 50% lower, factor 0 any rolls, a populationSwap total 58 reads 58 for sale without it, each with its title, no rolls lowered chip beside a soften chip, every other row as before and price and band unchanged', () => {
    const half = withFacts({ soften: { path: 'explicit', factor: 0.5 } });
    const any = withFacts({ soften: { path: 'explicit', factor: 0 } });
    const swap = withFacts({
      loweredMins: false,
      populationSwap: { droppedText: DROPPED, ratio: 58, total: 58 },
    });
    const lowered = withFacts({});

    expect(ladderChips(half)).toEqual([
      {
        id: 'soften',
        cls: 'ew-fact ew-fact-soften',
        tone: 'muted',
        text: 'rolls up to 50% lower included',
        title: 'items with lower rolls were compared too, because too few match yours',
      },
    ]);
    expect(ladderChips(any)).toEqual([
      {
        id: 'soften',
        cls: 'ew-fact ew-fact-soften',
        tone: 'muted',
        text: 'any rolls included',
        title: 'items with lower rolls were compared too, because too few match yours',
      },
    ]);
    expect(ladderChips(swap)).toEqual([
      {
        id: 'held',
        cls: 'ew-fact ew-fact-held',
        tone: 'warn',
        text: 'priced with its rare modifier',
        title: `only items with "${DROPPED}" were compared: without it there are 58 times as many for sale`,
      },
      {
        id: 'refused',
        cls: 'ew-fact ew-fact-refused',
        tone: 'muted',
        text: '58 for sale without it',
        title: `58 similar items are for sale without "${DROPPED}"; they were not compared`,
      },
    ]);
    // Without a soften, loweredMins still reads as before; a swap with no total shows no refused chip.
    expect(ladderChips(lowered).map((c) => [c.id, c.text])).toEqual([
      ['rolls', 'lower rolls included'],
    ]);
    expect(
      ladderChips(
        withFacts({
          loweredMins: false,
          populationSwap: { droppedText: DROPPED, ratio: 2, total: null },
        }),
      ).map((c) => c.id),
    ).toEqual(['held']);
    // The chips read facts only: price and band stay the answer's.
    for (const answer of [half, any, swap]) {
      expect([answer.price, answer.band]).toEqual([ringAnswer().price, ringAnswer().band]);
    }
  });
});
