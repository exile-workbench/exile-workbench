// @layer unit. The card draws a PoE2 price in the largest unit it reaches with the smaller ones in brackets, its band and the market asks in that unit, each amount copied with its unit, and auto-copy still writes the answer's own unit; PoE1's card stays as it was. Every shown block is the daemon's own showPrice.
// @vitest-environment happy-dom
import { ChaosSchema, PriceProgressSchema } from '@exile-workbench/contracts';
import { showPrice } from '@exile-workbench/pricing';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PriceBlock from './PriceBlock.vue';
import { maybeAutoCopy } from './auto-copy.ts';
import { clipboardWrites } from './clipboard.testkit.ts';
import type { PriceReply } from './panel-state.ts';
import type { DoorOutcome } from './price-door.ts';
import { EXCHANGED, RING } from './ring-answer.testkit.ts';

type Game = 'poe1' | 'poe2';

const chaos = (n: number) => ChaosSchema.parse(n);
const priceOf = (n: number) => ({ amount: chaos(n), currency: 'chaos' }) as const;
/** 1 divine = 40 chaos = 1200 exalted. */
const RATES = { divine: chaos(40), exalted: chaos(1 / 30) } as const;
const LEFT_OUT = { info: null, outliersRemoved: 0, droppedMine: 0 } as const;

/** An answer of `low` to `high` chaos, priced at `at` (the low when absent), with the market asking `asks`, as the daemon answers an ask in the game's own unit. */
const answerOf = (
  over: {
    readonly low: number;
    readonly high: number;
    readonly asks: number;
    readonly at?: number;
  },
  game: Game = 'poe2',
) => {
  const { low, high, asks, at = low } = over;
  const price = priceOf(at);
  const band = { low: chaos(low), high: chaos(high) };
  const marketAsks = chaos(asks);
  const run = { price, band, rates: RATES, marketAsks, comparables: 20, ...LEFT_OUT };
  return {
    ...RING,
    ...{
      game,
      basis: 'band' as const,
      price,
      band,
      marketAsks,
      divine: at / RATES.divine,
      rates: RATES,
    },
    shown: showPrice(run, game === 'poe1' ? 'chaos' : 'exalted', game),
  };
};

const divineAnswer = () => answerOf({ low: 60, high: 100, asks: 100 });
const chaosAnswer = () => answerOf({ low: 3, high: 4.5, asks: 4.5 });

/** 40 of 1.5 chaos each: 60 chaos together. */
const stackAnswer = () => {
  const price = priceOf(1.5);
  const stack = { size: 40, total: chaos(60) };
  const run = { price, band: null, rates: RATES, stack, marketAsks: null, comparables: 0 };
  return {
    ...{ ...RING, ...EXCHANGED, price, stack, divine: 1.5 / RATES.divine, rates: RATES },
    shown: showPrice({ ...run, ...LEFT_OUT }, 'exalted'),
  };
};

const replyOf = (answer: object): PriceReply => ({
  kind: 'answer',
  httpStatus: 200,
  text: JSON.stringify(answer),
});

const draw = (outcome: Partial<DoorOutcome>, game: Game = 'poe2') =>
  mount(PriceBlock, {
    props: {
      outcome: { view: 'ok', reply: null, canRefresh: false, progress: null, ...outcome },
      unitName: (unit: string) => unit,
      converts: game === 'poe2',
    },
  });
const drawn = (answer: object, game: Game = 'poe2') => draw({ reply: replyOf(answer) }, game);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a price in the unit it reaches', () => {
  it('reads divine, then chaos and exalted in brackets, the band in divine, and each amount copies with its unit', async () => {
    const writes = clipboardWrites();
    const card = drawn(divineAnswer());

    expect(card.get('.ew-shown').text()).toBe('1.5 divine (60 chaos, 1800 exalted)');
    expect(card.get('.ew-band').text()).toBe('1.5 – 2.5 divine');
    for (const amount of card.findAll('.ew-shown button, .ew-band-high')) {
      await amount.trigger('click');
    }
    await vi.advanceTimersByTimeAsync(0);
    expect(writes).toEqual(['1.5 divine', '60 chaos', '1800 exalted', '2.5 divine']);
  });

  it("the band's low stands beside a price under it as the ask for somebody who can wait, copied as drawn, and auto-copy writes the price", async () => {
    const writes = clipboardWrites();
    const answer = answerOf({ at: 1.5, low: 3, high: 4.5, asks: 4 });
    const card = drawn(answer);

    expect(card.get('.ew-shown').text()).toBe('1.5 chaos (45 exalted)');
    expect(card.get('.ew-band').text()).toBe('3 chaos if you can wait, up to 4.5');
    await card.get('.ew-band-low').trigger('click');
    await vi.advanceTimersByTimeAsync(0);
    expect(writes).toEqual(['3 chaos']);

    const auto = { suggestAutoCopy: true, askedAgain: false } as const;
    expect(maybeAutoCopy(replyOf(answer), auto, vi.fn<(text: string) => void>())).toBe(
      '45 exalted',
    );
  });

  it.each([
    { name: 'the price is the low, as in every older answer', at: 3, low: 3, says: '3 – 39 chaos' },
    { name: 'one step of a tenth apart', at: 3, low: 3.1, says: '3.1 – 39 chaos' },
    {
      name: 'two steps of a tenth apart',
      at: 3,
      low: 3.2,
      says: '3.2 chaos if you can wait, up to 39',
    },
    { name: 'one whole step apart from 10 up', at: 20, low: 21, says: '21 – 39 chaos' },
    { name: 'two whole steps apart', at: 20, low: 22, says: '22 chaos if you can wait, up to 39' },
    {
      name: 'a band of one number over the price',
      at: 4,
      low: 39,
      says: '39 chaos if you can wait',
    },
    { name: 'a tenth of a divine apart', at: 60, low: 64, high: 100, says: '1.6 – 2.5 divine' },
    {
      name: 'far apart in divine',
      at: 60,
      low: 80,
      high: 100,
      says: '2 divine if you can wait, up to 2.5',
    },
  ])(
    'the low is an ask to wait for from more than one step of rounding over the price: $name',
    ({ at, low, high = 39, says }) => {
      const card = drawn(answerOf({ at, low, high, asks: high }));
      expect(card.get('.ew-band').text()).toBe(says);
      expect(card.findAll('.ew-band button')).toHaveLength(low === high ? 1 : 2);
    },
  );

  it('the market asks stand in the unit of the headline and the band, and an answer without their chaos amount keeps its own', () => {
    const answer = chaosAnswer();
    const { marketAsks, ...older } = answer;

    expect(answer.shown.market?.asks).toBe(135);
    expect(drawn(answer).get('.ew-band').text()).toBe('3 – 4.5 chaos');
    expect(drawn(answer).get('.ew-strip-asks').text()).toBe(
      `market asks ${String(marketAsks)} chaos`,
    );
    expect(drawn(older).get('.ew-strip-asks').text()).toBe('market asks 135 exalted');
  });

  it('a partial price keeps "at least" in front', () => {
    const card = drawn({ ...chaosAnswer(), partial: true, warnings: ['priced without 1 line'] });

    expect(card.get('.ew-shown').text()).toBe('at least 3 chaos (90 exalted)');
  });

  it("a stack's total and its price of one each stand in their own unit, each copied as drawn", async () => {
    const writes = clipboardWrites();
    const card = drawn(stackAnswer());

    expect(card.get('.ew-shown').text()).toBe('1.5 divine (60 chaos, 1800 exalted)');
    expect(card.get('.ew-each').text()).toBe('1.5 chaos (45 exalted) each');
    await card.get('.ew-each-amount').trigger('click');
    await vi.advanceTimersByTimeAsync(0);
    expect(writes).toEqual(['1.5 chaos']);
  });

  it('the first guess stands in the unit of the answer that follows it, its market asks too', () => {
    const answer = answerOf({ at: 1.5, low: 3, high: 4.5, asks: 4.5 });
    const { shown, rates, price, band, marketAsks } = answer;
    const guess = draw({
      view: 'running',
      progress: PriceProgressSchema.parse({
        ...{ ask: '0123456789abcdef', phase: 'searching', search: null, wait: null },
        provisional: { ...shown, chaos: { price: price.amount, band, rates, marketAsks } },
      }),
    });

    expect(guess.get('.ew-shown').text()).toBe('1.5 chaos (45 exalted)');
    for (const row of ['.ew-shown', '.ew-band', '.ew-strip-asks']) {
      expect(guess.get(row).text()).toBe(drawn(answer).get(row).text());
    }
  });

  it('auto-copy still writes the unit of the answer', () => {
    const written: string[] = [];

    maybeAutoCopy(replyOf(chaosAnswer()), { suggestAutoCopy: true, askedAgain: false }, (text) => {
      written.push(text);
    });
    expect(written).toEqual(['90 exalted']);
  });

  it("PoE1's card is as before: chaos with its share of a divine, a bare band and the market asks in chaos", () => {
    const card = drawn(answerOf({ low: 6, high: 9, asks: 60 }, 'poe1'), 'poe1');

    expect(card.get('.ew-shown').text()).toBe('6 chaos (0.2 divine)');
    expect(card.get('.ew-band').text()).toBe('6 – 9');
    expect(card.get('.ew-strip-asks').text()).toBe('market asks 60 chaos');
  });
});
