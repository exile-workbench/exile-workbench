// @layer unit. S6 R31, AC30: auto-copy puts `<shown.price> <shown.unit>` through set-clipboard after an ok answer, and
// nothing for a null price, a cached re-open or a false setting.
import { readFixture } from '@exile-workbench/config/testing';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { maybeAutoCopy } from './auto-copy.ts';
import type { PriceReply } from './panel-state.ts';

const PAGE = 'packages/contracts/fixtures/price/page-price-item-poe2.json';

const responseOf = async (name: string): Promise<unknown> => {
  const page: unknown = await new Response(readFixture(PAGE)).json();
  const cases: unknown = Reflect.get(Object(page), 'cases');
  return Reflect.get(Object(Reflect.get(Object(cases), name)), 'response');
};

const okReply = (body: unknown): PriceReply => ({
  kind: 'answer',
  httpStatus: 200,
  text: JSON.stringify(body),
});

const copied = (reply: PriceReply, opts: Parameters<typeof maybeAutoCopy>[1]): string[] => {
  const setClipboard = vi.fn<(text: string) => void>();
  maybeAutoCopy(reply, opts, setClipboard);
  return setClipboard.mock.calls.map(([text]) => text);
};

const ON = { suggestAutoCopy: true, askedAgain: false } as const;

describe('auto-copy', () => {
  it('an ok answer puts the shown price and unit through set-clipboard, a null price, a cached re-open and a false setting copy nothing', async () => {
    const ok = okReply(await responseOf('ringExalted'));
    expect(copied(ok, ON)).toEqual(['40 exalted']);

    // insufficient with a null price (staleBand) and no-market: nothing.
    expect(copied(okReply(await responseOf('staleBand')), ON)).toEqual([]);
    expect(copied(okReply(await responseOf('noMarket')), ON)).toEqual([]);

    // A cached answer from a re-open: nothing. The same answer the user asked for again: copied.
    const cached = okReply(await responseOf('replayed'));
    expect(copied(cached, ON)).toEqual([]);
    expect(copied(cached, { suggestAutoCopy: true, askedAgain: true })).toEqual(['40 exalted']);

    // The setting off: nothing.
    expect(copied(ok, { suggestAutoCopy: false, askedAgain: false })).toEqual([]);
    expect(copied(ok, { suggestAutoCopy: false, askedAgain: true })).toEqual([]);

    // A refusal, a fault and a 200 that does not parse: nothing.
    const refusal = { ok: false, error: 'rate limited', reason: 'rate-limited', retryAfterSec: 3 };
    expect(copied({ kind: 'answer', httpStatus: 429, text: JSON.stringify(refusal) }, ON)).toEqual(
      [],
    );
    expect(copied({ kind: 'no-answer', cause: 'ECONNREFUSED' }, ON)).toEqual([]);
    expect(copied({ kind: 'answer', httpStatus: 200, text: 'not json' }, ON)).toEqual([]);
  });

  it('answers the text it wrote, for the panel to mark, and null when it wrote nothing', async () => {
    const ok = okReply(await responseOf('ringExalted'));
    expect(maybeAutoCopy(ok, ON, vi.fn<(text: string) => void>())).toBe('40 exalted');
    const off = { suggestAutoCopy: false, askedAgain: false };
    expect(maybeAutoCopy(ok, off, vi.fn<(text: string) => void>())).toBeNull();
  });

  // A partial price is never put on the clipboard.
  it('a partial answer copies nothing, asked again or not', async () => {
    const full: unknown = await responseOf('ringExalted');
    const partial: unknown = Object.assign({}, full, { partial: true });

    expect(copied(okReply(partial), ON)).toEqual([]);
    expect(copied(okReply(partial), { suggestAutoCopy: true, askedAgain: true })).toEqual([]);
  });

  // An item marked trash leaves the clipboard alone.
  it('a trash answer copies nothing, asked again or not', async () => {
    const trash: unknown = Object.assign({}, await responseOf('ringExalted'), { trash: true });

    expect(copied(okReply(trash), ON)).toEqual([]);
    expect(copied(okReply(trash), { suggestAutoCopy: true, askedAgain: true })).toEqual([]);
  });

  // A stack copies the price of one exactly; the card's total stays as it is. Review W6: three digits
  // that count at any size, in the card's unit, never more than the price has.
  const stackCopy = async (one: {
    readonly chaos: number;
    readonly unit: 'chaos' | 'exalted' | 'divine';
    readonly shownPrice: number;
  }) => {
    const stack: unknown = await responseOf('currencyStack');
    const answer = Object.assign({}, stack, {
      price: { amount: one.chaos, currency: 'chaos' },
      stack: { size: 5000, total: one.chaos * 5000 },
      shown: {
        unit: one.unit,
        price: one.shownPrice,
        band: null,
        info: null,
        stack: { size: 5000, total: 51 },
      },
    });
    return copied(okReply(answer), ON);
  };

  it.each([
    {
      what: '5000 cheap items about 0.01 chaos each',
      chaos: 0.0102,
      unit: 'chaos',
      shownPrice: 0.1,
      text: '0.0102 chaos',
    },
    {
      what: 'the 7 alchemy orbs of the fixture',
      chaos: 0.05514256,
      unit: 'exalted',
      shownPrice: 3.9,
      text: '3.93 exalted',
    },
    {
      what: 'a stack at 0.055 chaos each',
      chaos: 0.05514256,
      unit: 'chaos',
      shownPrice: 0.1,
      text: '0.0551 chaos',
    },
    {
      what: 'a stack too cheap for a decimal, as a ratio the note takes',
      chaos: 0.004,
      unit: 'chaos',
      shownPrice: 0.1,
      text: '1/250 chaos',
    },
    {
      what: 'a stack at 1.04 chaos each, the card reading 1',
      chaos: 1.04,
      unit: 'chaos',
      shownPrice: 1,
      text: '1.04 chaos',
    },
    {
      what: 'a stack at 1.5 chaos each, no digit more than it has',
      chaos: 1.5,
      unit: 'chaos',
      shownPrice: 1.5,
      text: '1.5 chaos',
    },
    {
      what: 'a stack at 165.385 chaos each, 15.5 divine at 10.67',
      chaos: 165.385,
      unit: 'divine',
      shownPrice: 15.5,
      text: '15.5 divine',
    },
    {
      what: 'a stack at 1234.6 chaos each, every whole digit kept',
      chaos: 1234.6,
      unit: 'chaos',
      shownPrice: 1235,
      text: '1235 chaos',
    },
    {
      what: 'a stack priced at nothing, the card number',
      chaos: 0,
      unit: 'chaos',
      shownPrice: 0,
      text: '0 chaos',
    },
  ] as const)('a stack of $what copies the price of one exactly', async ({ text, ...one }) => {
    expect(await stackCopy(one)).toEqual([text]);
  });

  const valueOf = (copy: string | undefined): number => {
    const amount = copy?.split(' ')[0] ?? '';
    const ratio = /^1\/(\d+)$/u.exec(amount);
    return ratio === null ? Number(amount) : 1 / Number(ratio[1]);
  };

  it('under one unit the copy is a positive number or 1/n within 5 % of the price of one, from one unit within 0.5 %', async () => {
    const near = async (chaos: number, within: number): Promise<boolean> => {
      const [copy] = await stackCopy({ chaos, unit: 'chaos', shownPrice: 0.1 });
      const value = valueOf(copy);
      return (
        /^(?:1\/[1-9]\d*|\d+(?:\.\d+)?) chaos$/u.test(copy ?? '') &&
        value > 0 &&
        Math.abs(value - chaos) <= within * chaos
      );
    };
    const under = fc.double({ min: 1e-6, max: 0.999_999, noNaN: true });
    const over = fc.double({ min: 1, max: 1e7, noNaN: true });
    await expect(
      fc.assert(fc.asyncProperty(under, async (chaos) => near(chaos, 0.05))),
    ).resolves.toBeUndefined();
    await expect(
      fc.assert(fc.asyncProperty(over, async (chaos) => near(chaos, 0.005))),
    ).resolves.toBeUndefined();
  });
});
