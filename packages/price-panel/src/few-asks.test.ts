// @layer unit. S20 R34, AC34: a card with no price names what the sellers of the few similar items ask, in one line of plain
// text: nothing on it copies, and the headline, the colours and auto-copy stay those of a card with no price.
// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PriceBlock from './PriceBlock.vue';
import { maybeAutoCopy } from './auto-copy.ts';
import { canRefresh, reduceAnswer, type PriceReply } from './panel-state.ts';
import { RING } from './ring-answer.testkit.ts';

const TOO_FEW = 'too few similar items: 4 for sale, a price needs at least 5';

const NAMES = {
  alch: 'Orb of Alchemy',
  chaos: 'Chaos Orb',
  divine: 'Divine Orb',
  exalted: 'Exalted Orb',
} as const;

type Ask = { readonly amount: number; readonly currency: string; readonly name?: string };
const ask = (amount: number, currency: keyof typeof NAMES): Ask => ({
  ...{ amount, currency },
  name: NAMES[currency],
});
const EXAMPLE = [ask(22, 'exalted'), ask(2, 'chaos'), ask(2, 'chaos'), ask(2, 'chaos')] as const;

const replyOf = (fewAsks: readonly Ask[] | undefined): PriceReply => ({
  kind: 'answer',
  httpStatus: 200,
  text: JSON.stringify({
    ...RING,
    ...{ status: 'insufficient_data', price: null, divine: null, basis: null, band: null },
    comparables: 4,
    warnings: [TOO_FEW],
    shown: {
      ...{ unit: 'exalted', price: null, band: null, info: null },
      market: { asks: null, comparables: 4, outliers: 0, own: 0 },
    },
    fewAsks,
  }),
});

const draw = (
  fewAsks: readonly Ask[] | undefined,
  over: { readonly compact?: boolean; readonly unitName?: (unit: string) => string } = {},
) => {
  const reply = replyOf(fewAsks);
  return mount(PriceBlock, {
    props: {
      unitName: (unit: string) => unit,
      ...over,
      outcome: {
        view: reduceAnswer(reply),
        reply,
        canRefresh: canRefresh(reply),
        progress: null,
      },
    },
  });
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('what the few sellers ask', () => {
  it.each([
    { asks: EXAMPLE, line: 'they ask 22 exalted, 2, 2 and 2 chaos' },
    { asks: [ask(2, 'chaos'), ask(2, 'chaos')], line: 'they ask 2 and 2 chaos' },
    {
      asks: [ask(40, 'exalted'), ask(3, 'chaos'), ask(90, 'exalted')],
      line: 'they ask 40 exalted, 3 chaos and 90 exalted',
    },
    {
      asks: [ask(234, 'divine'), ask(1234.5, 'divine'), ask(1_234_567, 'alch')],
      line: 'they ask 234, 1234.5 divine and 1234567 Orb of Alchemy',
    },
  ])('"$line" under "no price", in the quick window and in the price window', ({ asks, line }) => {
    for (const compact of [true, false]) {
      const card = draw(asks, { compact });

      expect(card.get('.ew-view').text()).toBe('no price');
      expect(card.get('.ew-few-asks').text()).toBe(line);
      expect(card.findAll('.ew-warnings li').map((li) => li.text())).toEqual([TOO_FEW]);
    }
  });

  it("a currency the card has a word for reads as the game's adapter words it, another by its item name", () => {
    const card = draw([...EXAMPLE, ask(5, 'alch')], { unitName: (unit) => `<${unit}>` });

    expect(card.get('.ew-few-asks').text()).toBe(
      'they ask 22 <exalted>, 2, 2, 2 <chaos> and 5 Orb of Alchemy',
    );
  });

  it('a currency the answer has no name for reads as its trade tag', () => {
    const card = draw([ask(1, 'chaos'), { amount: 3, currency: 'no-such-orb' }]);

    expect(card.get('.ew-few-asks').text()).toBe('they ask 1 chaos and 3 no-such-orb');
  });

  it('the line is no price: no headline, no amount to press, no price or warning colour, and auto-copy writes nothing', () => {
    const card = draw(EXAMPLE);
    const setClipboard = vi.fn<(text: string) => void>();
    const copied = maybeAutoCopy(
      replyOf(EXAMPLE),
      { suggestAutoCopy: true, askedAgain: true },
      setClipboard,
    );

    expect(card.get('.ew-few-asks').attributes('class')).not.toMatch(/ew-(?:warn|pos|neg|price)/u);
    expect([card.find('.ew-headline').exists(), card.find('.ew-amount').exists()]).toEqual([
      false,
      false,
    ]);
    expect(copied).toBeNull();
    expect(setClipboard).not.toHaveBeenCalled();
  });

  it('an answer that names no asks draws no line', () => {
    expect(draw(undefined).find('.ew-few-asks').exists()).toBe(false);
  });
});
