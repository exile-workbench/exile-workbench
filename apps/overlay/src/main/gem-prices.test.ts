// @layer unit. What a waiting gem's row says once the trade site answered, refused or did not: its price in the list's own units, or the reason in a few words.
import { PRICE_REFUSAL_STATUS } from '@exile-workbench/contracts';
import { listAnswerOf, type VisionNamed } from '@exile-workbench/contracts/vision';
import { describe, expect, it } from 'vitest';

import type { DaemonClient } from './daemon-client/client.ts';
import { priceGems } from './gem-prices.ts';
import { gemAnswer } from './gem-prices.testkit.ts';

type Reply = Awaited<ReturnType<DaemonClient['price']>>;

const reply = (body: object, status = 200): Reply => ({
  ...{ kind: 'answer', status, body: JSON.stringify(body) },
  ...{ contentType: 'application/json', retryAfter: null, rateHeaders: {} },
});

const PRICED = gemAnswer(4);
const UNPRICED = {
  ...PRICED,
  ...{ status: 'no-market', price: null, divine: null, basis: null, band: null, comparables: 0 },
  ...{ queryId: null, rung: null, warnings: ['nobody sells it'] },
  shown: { unit: 'exalted', price: null, band: null, info: null },
} as const;
const refusal = (reason: keyof typeof PRICE_REFUSAL_STATUS): Reply =>
  reply({ ok: false, error: 'why', reason, retryAfterSec: 3 }, PRICE_REFUSAL_STATUS[reason]);

const GEM = { name: 'Rain of Blades', score: 100, floor: true } as const;

/** The one gem of a list once `answer` came. */
const pricedBy = async (answer: Reply): Promise<VisionNamed> => {
  const gem = { ...GEM, price: null, why: null, warnings: [] } as const;
  const row = { text: '', box: { x: 0, y: 0, w: 9, h: 9 }, count: 1, level: null } as const;
  const list = listAnswerOf({
    game: 'poe2',
    rows: [{ ...row, item: { ...gem, ask: 'its text' } }],
    isWhole: true,
  });
  const told: (VisionNamed | null | undefined)[] = [];
  await priceGems(async () => Promise.resolve(answer), list, {
    gone: new AbortController().signal,
    shown: ({ rows }) => told.push(rows[0]?.item),
  });
  const [item, ...more] = told;
  if (item === null || item === undefined || more.length > 0) {
    throw new Error(`not one item: ${JSON.stringify(told)}`);
  }
  return item;
};

describe('the trade price of a gem in the list', () => {
  it('is the answer’s own price in chaos, divine and exalted', async () => {
    const price = { chaos: 4, divine: 0.02, exalted: 8 };

    expect(await pricedBy(reply(PRICED))).toEqual({
      ...GEM,
      ...{ price, why: null, warnings: [] },
    });
  });

  it.each([
    ['no listing', reply(UNPRICED), 'none for sale'],
    [
      'asks that set no price',
      reply({ ...UNPRICED, status: 'insufficient_data' }),
      'no price from the asks found',
    ],
    ['a busy trade site', refusal('budget'), 'the trade site is busy'],
    ['a lost sign-in', refusal('session-refused'), 'no access to the trade site'],
    ['a delisted league or none set', refusal('no-league'), 'no league to price in'],
    ['a refused search', refusal('trade-error'), 'the trade search failed'],
    ['an answer of no contract', reply({ ok: true }), 'the trade search failed'],
    ['a daemon that went away', { kind: 'unreachable', cause: 'x' }, 'the daemon does not answer'],
  ] as const)(
    '%s is said in a few words, and the row waits no more',
    async (_what, answer, why) => {
      expect(await pricedBy(answer)).toEqual({ ...GEM, price: null, why, warnings: [] });
    },
  );
});
