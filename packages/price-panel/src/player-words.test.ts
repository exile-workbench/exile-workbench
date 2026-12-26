// @layer unit. S20 R20-R26, AC14-AC18: the card says each fact once and in a player's words: a sentence per refusal reason with the daemon's text under it, "Try again" where a second try can help, a wait that counts down and goes away, a stack's total, a partial price as a floor, no band of one number.
// @vitest-environment happy-dom
import {
  candidatesTail,
  PRICE_REFUSAL_STATUS,
  PriceRefusalReasonSchema,
  REASON_JOIN,
  stackWarning,
  type PriceRefusalReason,
} from '@exile-workbench/contracts';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PriceBlock from './PriceBlock.vue';
import PriceCheck from './PriceCheck.vue';
import { clipboardWrites } from './clipboard.testkit.ts';
import type { DoorFetch, PriceGameAdapter } from './adapter.ts';
import { canRefresh, reduceAnswer, type PriceReply } from './panel-state.ts';
import { EXCHANGED, RING } from './ring-answer.testkit.ts';

const STALE = {
  droppedMods: [],
  loweredMins: false,
  soften: null,
  relaxedIdentity: [],
  medianAgeDays: 5.4,
  freshCount: 0,
  stale: true,
  priceFixing: false,
  populationSwap: null,
} as const;

const NO_PRICE = { basis: null, price: null, divine: null, band: null } as const;
const CANDIDATES = {
  ...RING,
  ...NO_PRICE,
  status: 'no-market',
  comparables: 0,
  queryId: null,
  rung: null,
  warnings: ['No market: nothing comparable is listed right now.'],
  shown: { unit: 'exalted', price: null, band: null, info: null },
  uniqueCandidates: ['Ventor', 'Andvarius'],
} as const;

/** The daemon's raw words: in none of the sentences. */
const RAW = 'raw_daemon_text: HTTP 400 {"code":2}';
const JARGON = /daemon|trade2|HTTP|cookie|\{|_/u;

const replyOf = (httpStatus: number, body: object): PriceReply => ({
  kind: 'answer',
  httpStatus,
  text: JSON.stringify(body),
});

const draw = (reply: PriceReply) =>
  mount(PriceBlock, {
    props: {
      unitName: (unit: string) => unit,
      outcome: {
        view: reduceAnswer(reply),
        reply,
        canRefresh: canRefresh(reply),
        progress: null,
      },
    },
  });

const refusal = (reason: PriceRefusalReason, retryAfterSec = 3): PriceReply => {
  const status = PRICE_REFUSAL_STATUS[reason];
  return replyOf(status, {
    ok: false,
    error: RAW,
    reason,
    ...(status === 429 ? { retryAfterSec } : {}),
  });
};

const reasons = (): PriceRefusalReason[] =>
  Object.keys(PRICE_REFUSAL_STATUS).map((key) => PriceRefusalReasonSchema.parse(key));

const flush = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('refusals', () => {
  it('every reason reads as its own plain sentence under a "no price" chip, the raw text a small selectable detail', () => {
    const sentences = reasons().map((reason) => {
      const card = draw(refusal(reason));
      expect(card.get('.ew-view').text(), reason).toBe('no price');
      expect(card.get('.ew-refused-detail').text(), reason).toBe(RAW);
      expect(card.get('.ew-refused-detail').classes()).toContain('select-text');
      return card.get('.ew-refused').text();
    });

    expect(sentences).toHaveLength(21);
    expect(new Set(sentences).size).toBe(21);
    for (const sentence of sentences) {
      expect(sentence).not.toMatch(JARGON);
      expect(sentence).toMatch(/^[A-Z].{20,130}\.$/u);
    }
  });

  it('a reason this build does not know, and a refusal with none, get the general sentence with the raw text under it', () => {
    for (const body of [{ reason: 'brand-new-reason' }, {}]) {
      const card = draw(replyOf(503, { ok: false, error: RAW, ...body }));
      expect(card.get('.ew-refused').text()).toBe(
        'This item could not be priced: try again, or search the trade site.',
      );
      expect(card.get('.ew-refused-detail').text()).toBe(RAW);
      expect(card.get('.ew-retry').text()).toBe('Try again');
    }
  });

  it('"Try again" stands on every reason a second try can fix and on none the item itself carries', async () => {
    const without = reasons()
      .filter((reason) => PRICE_REFUSAL_STATUS[reason] !== 429)
      .filter((reason) => !draw(refusal(reason)).find('.ew-retry').exists());

    expect(without).toEqual([
      'bad-request',
      'not-advanced',
      'not-ported',
      'not-tradeable',
      'line-not-read',
      'unmapped-lines',
      'no-trade-id',
      'unidentified-rare',
      'no-searchable-stat',
    ]);
    const card = draw(refusal('upstream'));
    await card.get('.ew-retry').trigger('click');
    expect(card.emitted('retry')).toHaveLength(1);
  });

  it('the wait counts down, goes away at zero, and only then "Try again" shows', async () => {
    const card = draw(refusal('rate-limited', 3));

    expect(card.get('.ew-wait').text()).toBe('wait 3 s');
    expect(card.find('.ew-retry').exists()).toBe(false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(card.get('.ew-wait').text()).toBe('wait 1 s');
    await vi.advanceTimersByTimeAsync(1000);
    expect(card.find('.ew-wait').exists()).toBe(false);
    expect(card.find('.ew-retry').exists()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('on a budget refusal, a wait that still runs holds "Try again" back', async () => {
    const reply = refusal('budget', 3);
    const card = mount(PriceBlock, {
      props: {
        unitName: (unit: string) => unit,
        outcome: { view: 'refused', reply, canRefresh: false, progress: null },
      },
    });

    expect(card.get('.ew-wait').text()).toBe('wait 3 s');
    expect(card.find('.ew-retry').exists()).toBe(false);
    await vi.advanceTimersByTimeAsync(3000);
    expect(card.find('.ew-wait').exists()).toBe(false);
    expect(card.find('.ew-retry').exists()).toBe(true);
  });

  it('game data that did not load asks for a restart, with the cause under it', () => {
    const card = draw(
      replyOf(503, { ok: false, error: 'game data: no core', reason: 'no-game-data' }),
    );

    expect(card.get('.ew-refused').text()).toBe(
      'Game data could not be loaded: restart Exile Workbench, then try again.',
    );
    expect(card.get('.ew-refused-detail').text()).toBe('game data: no core');
  });

  it('no answer from main reads as one sentence with the raw cause under it, and can be tried again', () => {
    const card = draw({ kind: 'no-answer', cause: 'Failed to fetch' });

    expect(card.get('.ew-view').text()).toBe('no answer');
    expect(card.get('.ew-fault').text()).toBe(
      'The price service does not answer: try again, or restart Exile Workbench if it stays so.',
    );
    expect(card.get('.ew-detail').text()).toBe('Failed to fetch');
    expect(card.find('.ew-retry').exists()).toBe(true);
  });
});

describe('try again', () => {
  it('asks the same item once more, the picked unique included', async () => {
    const bodies: string[] = [];
    const replies = [
      { status: 200, body: CANDIDATES },
      { status: 502, body: { ok: false, error: RAW, reason: 'upstream' } },
      { status: 200, body: RING },
    ] as const;
    const fetch: DoorFetch = async (path, init) => {
      const reply = path === '/ew/price' ? replies[bodies.length] : undefined;
      if (reply !== undefined) {
        bodies.push(init.body ?? '');
      }
      return Promise.resolve({
        status: reply?.status ?? 503,
        text: async () => Promise.resolve(JSON.stringify(reply?.body ?? {})),
      });
    };
    const adapter: PriceGameAdapter = {
      requestOf: (item) => ({ game: 'poe2', unit: 'exalted', ...item }),
      unitName: (unit) => unit,
      host: {
        fetch,
        setClipboard: () => undefined,
        autoCopy: () => false,
        onProgress: () => () => undefined,
      },
    };
    const check = mount(PriceCheck, { props: { adapter, item: { itemText: 'Ring' } } });
    await flush();
    await check.get('.ew-candidate').trigger('click');
    await flush();
    await check.get('.ew-retry').trigger('click');
    await flush();

    expect(bodies).toHaveLength(3);
    expect(bodies[1]).toContain('"unidUnique":"Ventor"');
    expect(bodies[2]).toBe(bodies[1]);
    expect(check.get('.ew-headline').text()).toBe('40');
    check.unmount();
  });
});

describe('each fact once', () => {
  it('a band of one number under the same headline is not drawn, a wider one is', () => {
    const flat = { ...RING, shown: { ...RING.shown, band: { low: 40, high: 40 } } };

    expect(draw(replyOf(200, flat)).get('.ew-headline').text()).toBe('40');
    expect(draw(replyOf(200, flat)).find('.ew-band').exists()).toBe(false);
    expect(draw(replyOf(200, RING)).get('.ew-band').text()).toBe('38 – 44');
  });

  it('the "no price" card says its reason once: each warning that is one of its causes is left out, another stays, whatever its words', () => {
    const card = draw(
      replyOf(200, {
        ...RING,
        ...NO_PRICE,
        status: 'insufficient_data',
        warnings: ['too few: 1', 'all old', 'too few: the base is rare'],
        shown: {
          unit: 'exalted',
          price: null,
          band: null,
          info: { low: 40, high: 40, reason: ['too few: 1', 'all old'].join(REASON_JOIN) },
        },
      }),
    );

    expect(card.get('.ew-reason').text()).toBe('too few: 1; all old');
    expect(card.findAll('.ew-warnings li').map((li) => li.text())).toEqual([
      'too few: the base is rare',
    ]);
    expect(card.get('.ew-info-range').text()).toBe('40');
    expect(card.find('.ew-spend').exists()).toBe(false);
  });
});

describe('a stack', () => {
  it('shows the total large with the price of one and the size beside it, each copied as drawn, and no line about the stack below', async () => {
    const writes = clipboardWrites();
    const card = draw(
      replyOf(200, {
        ...RING,
        ...EXCHANGED,
        stack: { size: 7, total: 3.92 },
        warnings: [stackWarning(7), 'another line'],
        shown: {
          unit: 'exalted',
          price: 4,
          band: null,
          info: null,
          alt: { amount: 0.3, unit: 'divine' },
          stack: { size: 7, total: 28 },
        },
      }),
    );

    expect(card.get('.ew-shown').text()).toBe('28 exalted');
    expect(card.get('.ew-each').text()).toBe('4 each');
    expect(card.get('.ew-stack').text()).toBe('stack of 7');
    expect(card.findAll('.ew-warnings li').map((li) => li.text())).toEqual(['another line']);
    await card.get('.ew-headline').trigger('click');
    await card.get('.ew-each-amount').trigger('click');
    expect(writes).toEqual(['28 exalted', '4 exalted']);
  });
});

describe('the uniques an unidentified copy can be', () => {
  it('stand on the buttons alone: the line of the daemon that names them is not drawn', () => {
    const line = `several uniques roll on the base${candidatesTail(CANDIDATES.uniqueCandidates)}`;
    const card = draw(replyOf(200, { ...CANDIDATES, warnings: [line, 'another line'] }));

    expect(card.findAll('.ew-warnings li').map((li) => li.text())).toEqual(['another line']);
  });
});
describe('a price under the smallest step', () => {
  it('reads "under 0.1 each" beside the total, and copies as before', () => {
    const answer = {
      ...RING,
      ...EXCHANGED,
      stack: { size: 5000, total: 50 },
      shown: {
        unit: 'chaos',
        price: 0.1,
        band: null,
        info: null,
        stack: { size: 5000, total: 50 },
      },
    } as const;

    const under = draw(replyOf(200, { ...answer, shown: { ...answer.shown, priceUnder: true } }));
    expect(under.get('.ew-shown').text()).toBe('50 chaos');
    expect(under.get('.ew-each').text()).toBe('under 0.1 each');
    expect(draw(replyOf(200, answer)).get('.ew-each').text()).toBe('0.1 each');
  });
});

describe('a partial price', () => {
  it('shows one amber chip and no green one, its headline marked "at least"', () => {
    const card = draw(
      replyOf(200, { ...RING, partial: true, warnings: ['priced without 1 line'] }),
    );
    const whole = draw(replyOf(200, RING));

    expect(card.findAll('.ew-status > span').map((chip) => chip.text())).toEqual([
      'may be far too low',
    ]);
    expect(card.get('.ew-partial').classes()).toContain('text-ew-warn');
    expect(card.get('.ew-shown').text()).toBe('at least 40 exalted');
    expect(whole.find('.ew-floor').exists()).toBe(false);
    expect(whole.get('.ew-view').text()).toBe('price');
  });
});

describe('layout rules of the card', () => {
  it('puts the price right under what the answer is, the facts about it after it', () => {
    const card = draw(replyOf(200, { ...RING, facts: STALE }));

    expect(
      [...card.get('.ew-card').element.children].map(
        (row) =>
          ['ew-status', 'ew-facts'].find((name) => row.classList.contains(name)) ??
          row.querySelector('.ew-headline')?.textContent.trim(),
      ),
    ).toEqual(['ew-status', '40', 'ew-facts']);
    expect(card.get('.ew-facts').text()).toContain('old listings');
  });

  it('breaks a word of any length inside the card, starts a borderless chip where the lines start, and gives the long parts a limit of their own', () => {
    const card = draw(
      replyOf(200, {
        ...RING,
        cached: true,
        ageMinutes: 7300,
        spend: { searches: 0, fetches: 0 },
        warnings: ['W'.repeat(900)],
      }),
    );

    expect(card.get('.ew-card').classes()).toContain('[overflow-wrap:anywhere]');
    expect(card.get('.ew-cached').text()).toBe('checked 5 days ago');
    expect(card.get('.ew-cached').classes()).toEqual(expect.arrayContaining(['px-0', 'border-0']));
    expect(card.get('.ew-cached').classes()).not.toContain('px-2');
    expect(card.get('.ew-warnings').classes()).toEqual(
      expect.arrayContaining(['max-h-[25vh]', 'overflow-y-auto']),
    );
  });
});
