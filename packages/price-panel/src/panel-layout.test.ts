// @layer unit. S20 R4, R8-R14, AC5-AC8 (moved with the block, S21 AC29): PriceBlock draws one ew-ui card (status row, headline, details), its chips from
// structured members only, the price large, the refresh control and the details on the kit's recipes.
// @vitest-environment happy-dom
import { badgeVariants, buttonVariants } from '@exile-workbench/ui/recipes';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PriceBlock from './PriceBlock.vue';
import { canRefresh, reduceAnswer, type PriceReply } from './panel-state.ts';

// The cases of packages/contracts/fixtures/price/page-price-item-poe2.json, written out as price-panel.test.ts does.
const OK = {
  ok: true,
  league: 'Forbidden Rites',
  game: 'poe2',
  status: 'ok',
  price: { amount: 0.5607673104716857, currency: 'chaos' },
  divine: 0.05255551175929576,
  rates: { divine: 10.67, exalted: 0.014019182761792143 },
  ratesFrom: {
    source: 'archived',
    downloadedMs: 1791756000000,
    bodySha256: 'e36aedc27fe80e8dd151923d12b4422ad8a89b23d4938d9cf3e097f64f2c02e1',
    overviewId: 41,
  },
  basis: 'anchor',
  band: { low: 0.5607673104716857, high: 0.5607673104716857 },
  floor: null,
  comparables: 20,
  queryId: 'search-2',
  rung: 2,
  spend: { searches: 2, fetches: 3 },
  cached: false,
  ageMinutes: 0,
  form: 'itemText',
  warnings: [],
  shown: { unit: 'exalted', price: 40, band: { low: 40, high: 40 }, info: null },
} as const;

// The fixture's thinExchange shape: an exchange line, no trade search.
const EXCHANGE = {
  ...OK,
  basis: 'exchange',
  band: null,
  comparables: 0,
  queryId: null,
  rung: null,
  spend: { searches: 0, fetches: 0 },
  shown: { unit: 'exalted', price: 2.2, band: null, info: null },
} as const;

/** S21 R2: the PoE2 adapter's unitName, the unit word itself. */
const same = (unit: string): string => unit;

const NO_PRICE = { price: null, divine: null, basis: null, band: null } as const;

const STALE_BAND = {
  ...OK,
  ...NO_PRICE,
  status: 'insufficient_data',
  warnings: ['no fresh asks: none listed or repriced in the last 2 days', 'the base is rare'],
  shown: {
    unit: 'exalted',
    price: null,
    band: null,
    info: {
      low: 40,
      high: 40,
      reason: 'no fresh asks: none listed or repriced in the last 2 days',
    },
  },
} as const;

const NO_MARKET = {
  ...OK,
  ...NO_PRICE,
  status: 'no-market',
  comparables: 0,
  queryId: null,
  rung: null,
  spend: { searches: 5, fetches: 0 },
  warnings: ['No market: nothing comparable is listed right now.'],
  shown: { unit: 'exalted', price: null, band: null, info: null },
} as const;

const reply = (httpStatus: number, body: unknown): PriceReply => ({
  kind: 'answer',
  httpStatus,
  text: JSON.stringify(body),
});

const render = (r: PriceReply | null) =>
  mount(PriceBlock, {
    props: {
      unitName: same,
      outcome:
        r === null
          ? { view: 'running', reply: null, canRefresh: false, progress: null }
          : { view: reduceAnswer(r), reply: r, canRefresh: canRefresh(r), progress: null },
    },
  });

const LIMITED = {
  ok: false,
  error: 'rate limited',
  reason: 'rate-limited',
  retryAfterSec: 7,
} as const;
// The card sits on a child of the .ew-ui scope root: the panel sheet's @scope rules skip the root itself.
const CARD = ['w-full', 'bg-card', 'text-card-foreground', 'border', 'rounded-lg'] as const;
const words = (classes: string): string[] => classes.split(/\s+/u).filter((c) => c !== '');

/** Every class of a recipe sits on the element. */
const expectRecipe = (wrapper: { classes: () => string[] }, recipe: string): void => {
  expect(wrapper.classes()).toEqual(expect.arrayContaining(words(recipe)));
};

/** A wrapper's root element, narrowed (a .vue import is untyped to the linter). */
const rootOf = (wrapper: { readonly element: unknown }): Element => {
  if (!(wrapper.element instanceof Element)) {
    throw new Error('the wrapper has no root element');
  }
  return wrapper.element;
};

/** The three blocks, in DOM order, as their hook class. */
const blocks = (panel: { readonly element: unknown }): string[] =>
  [...rootOf(panel).querySelectorAll('.ew-status, .ew-shown, .ew-details')].map(
    (el) => ['ew-status', 'ew-shown', 'ew-details'].find((c) => el.classList.contains(c)) ?? '',
  );

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('panel layout', () => {
  it('each view of the written-out cases draws the ew-ui card with the status row, headline and details in order, the view chip with its label and tone, the cached, thin and unid chips only when set, and idle draws a bare root', () => {
    const views = [
      {
        panel: render(reply(200, OK)),
        view: 'ok',
        label: 'price',
        tone: 'pos',
        blocks: ['ew-status', 'ew-shown'],
      },
      {
        panel: render(reply(200, STALE_BAND)),
        view: 'insufficient',
        label: 'no price',
        tone: 'warn',
        blocks: ['ew-status', 'ew-details'],
      },
      {
        panel: render(reply(200, NO_MARKET)),
        view: 'no-market',
        label: 'none listed',
        tone: 'muted',
        blocks: ['ew-status', 'ew-details'],
      },
      {
        panel: render(reply(200, { ...NO_MARKET, uniqueCandidates: ['Ventor'] })),
        view: 'candidates',
        label: 'which one is it?',
        tone: 'warn',
        blocks: ['ew-status', 'ew-details'],
      },
      {
        panel: render(reply(429, LIMITED)),
        view: 'refused',
        label: 'no price',
        tone: 'warn',
        blocks: ['ew-status', 'ew-details'],
      },
      {
        panel: render({ kind: 'no-answer', cause: 'ECONNREFUSED' }),
        view: 'fault',
        label: 'no answer',
        tone: 'danger',
        blocks: ['ew-status', 'ew-details'],
      },
      {
        panel: render(null),
        view: 'running',
        label: 'pricing…',
        tone: 'muted',
        blocks: ['ew-status'],
      },
    ] as const;
    for (const { panel, view, label, tone, blocks: order } of views) {
      expect(panel.classes()).toEqual(
        expect.arrayContaining(['ew-price-panel', `ew-view-${view}`, 'ew-ui']),
      );
      expect(panel.get('.ew-card').classes()).toEqual(expect.arrayContaining([...CARD]));
      expect(blocks(panel)).toEqual(order);
      const chip = panel.get('.ew-status .ew-view');
      expect(chip.element.tagName).toBe('SPAN');
      expect(chip.text()).toBe(label);
      expect(chip.classes()).toContain(
        { pos: 'text-ew-pos', warn: 'text-ew-warn', muted: 'text-ew-2', danger: 'text-ew-neg' }[
          tone
        ],
      );
      expect(panel.find('.ew-cached').exists()).toBe(false);
      expect(panel.find('.ew-thin').exists()).toBe(false);
      expect(panel.find('.ew-unid').exists()).toBe(false);
    }

    const flagged = render(
      reply(200, { ...EXCHANGE, cached: true, ageMinutes: 30, thin: true, unidentified: true }),
    );
    const cached = flagged.get('.ew-status .ew-cached');
    expect(cached.text()).toBe('checked 30 min ago');
    // S20 R24: a borderless chip keeps the muted recipe without its border and side padding.
    expect(cached.classes()).toEqual(expect.arrayContaining(['text-ew-2', 'border-0', 'px-0']));
    const thin = flagged.get('.ew-facts .ew-thin');
    expect(thin.text()).toBe('rarely traded');
    expect(thin.attributes('title')).toBe(
      'poe.ninja saw less than one of these traded at this price, so it may not sell there',
    );
    expectRecipe(thin, badgeVariants({ variant: 'warn' }));
    const unid = flagged.get('.ew-facts .ew-unid');
    expect(unid.text()).toBe('price while unidentified');
    expect(unid.attributes('title')).toBe(
      'compared with unidentified copies only: the identified item trades at a different price',
    );
    expectRecipe(unid, badgeVariants({ variant: 'warn' }));

    const idle = mount(PriceBlock, {
      props: {
        unitName: same,
        outcome: { view: 'idle', reply: null, canRefresh: false, progress: null },
      },
    });
    expect(idle.classes()).toEqual(
      expect.arrayContaining(['ew-price-panel', 'ew-view-idle', 'ew-ui']),
    );
    for (const card of CARD) {
      expect(idle.classes()).not.toContain(card);
    }
    expect(rootOf(idle).childElementCount).toBe(0);
  });

  it('an ok answer with the old market warning keeps its headline and says the warning on a line under it, never "no price"', () => {
    const old = 'Old listings: the newest of 5 similar items was listed or repriced 8 days ago.';
    const panel = render(reply(200, { ...OK, warnings: [old] }));

    expect(panel.get('.ew-headline').text()).toBe('40');
    expect(panel.findAll('.ew-warnings li').map((li) => li.text())).toEqual([old]);
    expect(blocks(panel)).toEqual(['ew-status', 'ew-shown', 'ew-details']);
    expect(panel.get('.ew-details').find('.ew-warnings').exists()).toBe(true);
    expect(panel.text()).not.toContain('no price');
  });
});

describe('headline', () => {
  it('an ok answer puts the text-4xl headline and the unit in ew-shown with click-to-copy titles and a toned copy mark, and the stale band draws no ew-shown with the unit after the 40', async () => {
    const ok = render(reply(200, { ...OK, shown: { ...OK.shown, band: { low: 38, high: 44 } } }));
    const headline = ok.get('.ew-shown .ew-headline');
    expect(headline.classes()).toEqual(
      expect.arrayContaining(['ew-amount', 'ew-price', 'text-4xl', 'font-bold', 'tabular-nums']),
    );
    expect(ok.get('.ew-shown .ew-unit').classes()).toEqual(
      expect.arrayContaining(['text-base', 'text-muted-foreground']),
    );
    expect(ok.get('.ew-band').classes()).toContain('text-sm');
    const amounts = ok.findAll('.ew-amount');
    expect(amounts).toHaveLength(3);
    for (const amount of amounts) {
      expect(amount.element.tagName).toBe('BUTTON');
      expect(amount.attributes('title')).toBe('click to copy');
      expect(amount.classes()).toContain('hover:bg-accent');
    }

    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    await headline.trigger('click');
    await vi.runAllTimersAsync();
    const copied = ok.get('.ew-copy-mark');
    expect(copied.text()).toBe('copied 40 exalted');
    expectRecipe(copied, badgeVariants({ variant: 'pos' }));
    expect(ok.find('.ew-shown .ew-copy-mark').exists()).toBe(false);
    write.mockRejectedValue(new Error('denied'));
    await headline.trigger('click');
    await vi.runAllTimersAsync();
    expectRecipe(ok.get('.ew-copy-mark'), badgeVariants({ variant: 'danger' }));

    const stale = render(reply(200, STALE_BAND));
    expect(stale.get('.ew-details').classes()).toEqual(
      expect.arrayContaining(['text-xs', 'text-muted-foreground', 'border-t']),
    );
    expect(stale.find('.ew-shown').exists()).toBe(false);
    expect(stale.get('.ew-info-range').text()).toBe('40');
    const unit = stale.get('.ew-info .ew-unit');
    expect(unit.text()).toBe('exalted');
    expect(stale.get('.ew-info-range').find('.ew-unit').exists()).toBe(false);
    const order = [...stale.get('.ew-info').element.querySelectorAll('.ew-info-range, .ew-unit')];
    expect(order.map((el) => el.className.includes('ew-unit'))).toEqual([false, true]);
  });
});

describe('controls', () => {
  it('the refresh button ends the status row with the outline default-size recipe, the rotate glyph, the text and the title and emits refresh once, and candidates, a 429 refusal, a fault and a paused refusal draw in the details with their recipes, tones and texts', async () => {
    const cached = render(
      reply(200, { ...OK, cached: true, ageMinutes: 30, spend: { searches: 0, fetches: 0 } }),
    );
    const status = cached.get('.ew-status');
    const refresh = status.get('.ew-refresh');
    expect(status.element.lastElementChild).toBe(refresh.element);
    expect(refresh.element.tagName).toBe('BUTTON');
    expectRecipe(refresh, buttonVariants({ variant: 'outline', size: 'default' }));
    expect(refresh.find('i.fas.fa-rotate-right').exists()).toBe(true);
    expect(refresh.text()).toBe('refresh');
    expect(refresh.attributes('title')).toBe('refresh: price this item again (spends searches)');
    await refresh.trigger('click');
    expect(cached.emitted('refresh')).toHaveLength(1);
    expect(render(reply(200, OK)).find('.ew-refresh').exists()).toBe(false);

    const candidates = render(
      reply(200, { ...NO_MARKET, uniqueCandidates: ['Ventor', 'Andvarius'] }),
    );
    const list = candidates.get('.ew-details .ew-candidates');
    expect(list.classes()).toEqual(expect.arrayContaining(['flex', 'flex-wrap']));
    for (const button of list.findAll('.ew-candidate')) {
      // Its height grows when the price takes a second line (S6 R49); one line is as high as every button.
      const recipe = buttonVariants({ variant: 'outline', size: 'default' });
      const grown = recipe
        .replace('h-7', 'h-auto min-h-7 max-w-full flex-wrap')
        .replace('justify-center', 'justify-start')
        .replace('whitespace-nowrap', 'whitespace-normal');
      expectRecipe(button, grown);
    }
    expect(candidates.findAll('.ew-details .ew-warnings li').map((li) => li.text())).toEqual([
      'No market: nothing comparable is listed right now.',
    ]);

    const limited = render(reply(429, { ...LIMITED, spend: { searches: 1, fetches: 2 } }));
    expect(limited.get('.ew-details .ew-refused-detail').text()).toBe('rate limited');
    expect(limited.get('.ew-details .ew-wait').text()).toBe('wait 7 s');

    const fault = render({ kind: 'no-answer', cause: 'ECONNREFUSED' });
    const faultLine = fault.get('.ew-details .ew-fault');
    expect(faultLine.text()).toContain('does not answer');
    expect(faultLine.classes()).toContain('text-ew-neg');
  });
});

describe('panel style', () => {
  it('mounting PricePanel twice leaves one style[data-ew-panel]', () => {
    for (const el of document.head.querySelectorAll('style[data-ew-panel]')) {
      el.remove();
    }
    render(reply(200, OK));
    render(null);
    expect(document.head.querySelectorAll('style[data-ew-panel]')).toHaveLength(1);
  });
});
