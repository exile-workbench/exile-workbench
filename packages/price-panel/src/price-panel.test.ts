// @layer unit. S6 R30, R31 (moved with the block, S21 AC29): PriceBlock draws every view of R30 with the answer's numbers, and a click on an amount copies it.
// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PriceBlock from './PriceBlock.vue';
import { canRefresh, reduceAnswer, type PriceReply } from './panel-state.ts';

// The cases of packages/contracts/fixtures/price/page-price-item-poe2.json, written out: readFixture resolves its root
// through `URL`, which happy-dom replaces.
const RING_EXALTED = {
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

/** S21 R2: the PoE2 adapter's unitName, the unit word itself. */
const same = (unit: string): string => unit;

const NO_PRICE = { price: null, divine: null, basis: null, band: null } as const;

const CASES = {
  ringExalted: RING_EXALTED,
  staleBand: {
    ...RING_EXALTED,
    ...NO_PRICE,
    status: 'insufficient_data',
    warnings: [
      'no fresh asks: none of the 20 comparables was listed or repriced in the last 2 days — the band 40 exalted is information, not a price',
    ],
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
  },
  thinAnchor: {
    ...RING_EXALTED,
    ...NO_PRICE,
    status: 'insufficient_data',
    warnings: ['too few identical items: other players list 2 with every modifier of yours'],
    shown: {
      unit: 'exalted',
      price: null,
      band: null,
      info: {
        low: 8.8,
        high: 10,
        unit: 'exalted',
        reason: 'too few identical items: other players list 2 with every modifier of yours',
        asks: [40, 44],
      },
    },
  },
  noMarket: {
    ...RING_EXALTED,
    ...NO_PRICE,
    status: 'no-market',
    comparables: 0,
    queryId: null,
    rung: null,
    spend: { searches: 5, fetches: 0 },
    warnings: ['No market: nothing comparable is listed right now.'],
    shown: { unit: 'exalted', price: null, band: null, info: null },
  },
  replayed: {
    ...RING_EXALTED,
    spend: { searches: 0, fetches: 0 },
    cached: true,
    ageMinutes: 30,
  },
} as const;

const responseOf = (name: keyof typeof CASES): Readonly<Record<string, unknown>> => CASES[name];

const reply = (httpStatus: number, body: unknown): PriceReply => ({
  kind: 'answer',
  httpStatus,
  text: JSON.stringify(body),
});

// The outcome the door would hand the panel: the view and the refresh flag from panel-state itself.
const render = (r: PriceReply) =>
  mount(PriceBlock, {
    props: {
      unitName: same,
      outcome: {
        view: reduceAnswer(r),
        reply: r,
        canRefresh: canRefresh(r),
        progress: null,
      },
    },
  });

// Vue's dev build arms a devtools timer on its first createApp: fake time keeps the unit layer free of real timers.
beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('price panel', () => {
  it('the views ok, insufficient, candidates, no-market, refused with the 429 wait and fault each render, and every view shows shown.price, shown.unit, the warnings and cached with ageMinutes where the answer has them', async () => {
    const ok = render(reply(200, responseOf('ringExalted')));
    expect(ok.classes()).toContain('ew-view-ok');
    expect(ok.get('.ew-price').text()).toBe('40');
    expect(ok.get('.ew-unit').text()).toBe('exalted');
    // The price and its unit read apart, never "40exalted".
    expect(ok.get('.ew-shown').text()).toBe('40 exalted');
    expect(ok.find('.ew-cached').exists()).toBe(false);

    const staleBand = responseOf('staleBand');
    const insufficient = render(reply(200, staleBand));
    expect(insufficient.classes()).toContain('ew-view-insufficient');
    expect(insufficient.find('.ew-price').exists()).toBe(false);
    expect(insufficient.get('.ew-unit').text()).toBe('exalted');
    expect(insufficient.get('.ew-info-low').text()).toBe('40');
    expect(insufficient.get('.ew-reason').text()).toContain('no fresh asks');

    const noMarketBody = responseOf('noMarket');
    const noMarket = render(reply(200, noMarketBody));
    expect(noMarket.classes()).toContain('ew-view-no-market');
    expect(noMarket.get('.ew-warnings').text()).toContain('No market');

    const candidates = render(
      reply(200, { ...noMarketBody, uniqueCandidates: ['Ventor', 'Andvarius'] }),
    );
    expect(candidates.classes()).toContain('ew-view-candidates');
    expect(candidates.findAll('.ew-candidate').map((b) => b.text())).toEqual([
      'Ventor',
      'Andvarius',
    ]);
    expect(candidates.find('.ew-candidates-source').exists()).toBe(false);
    await candidates.get('.ew-candidate').trigger('click');
    expect(candidates.emitted('pick')).toEqual([['Ventor']]);

    const cachedBody = responseOf('replayed');
    const cached = render(reply(200, cachedBody));
    expect(cached.classes()).toContain('ew-view-ok');
    expect(cached.get('.ew-cached').text()).toBe('checked 30 min ago');
    await cached.get('.ew-refresh').trigger('click');
    expect(cached.emitted('refresh')).toHaveLength(1);

    const budget = { ok: false, error: 'budget', reason: 'budget', retryAfterSec: 5 };
    const full = render(reply(429, budget));
    expect(full.classes()).toContain('ew-view-refused');
    expect(full.get('.ew-refused-detail').text()).toBe('budget');
    expect(full.get('.ew-wait').text()).toBe('wait 5 s');

    const limited = { ok: false, error: 'rate limited', reason: 'rate-limited', retryAfterSec: 7 };
    const refused = render(reply(429, limited));
    expect(refused.classes()).toContain('ew-view-refused');
    expect(refused.get('.ew-refused-detail').text()).toBe('rate limited');
    expect(refused.get('.ew-wait').text()).toBe('wait 7 s');

    // The old door's refusal has no reason and no wait: the general sentence over its own text, no wait line.
    const legacy = render(reply(503, { ok: false, error: 'no poe2 league configured' }));
    expect(legacy.classes()).toContain('ew-view-refused');
    expect(legacy.get('.ew-refused-detail').text()).toBe('no poe2 league configured');
    expect(legacy.find('.ew-wait').exists()).toBe(false);

    const fault = render({ kind: 'no-answer', cause: 'ECONNREFUSED' });
    expect(fault.classes()).toContain('ew-view-fault');
    expect(fault.get('.ew-detail').text()).toBe('ECONNREFUSED');
    const notJson = render({ kind: 'answer', httpStatus: 200, text: '<html>' });
    expect(notJson.classes()).toContain('ew-view-fault');
    expect(notJson.find('.ew-fault').exists()).toBe(true);
  });

  it('each candidate button shows its poe.ninja price in the order of the answer, the unpriced last by name alone, and a press asks for that unique', async () => {
    const drawn = render(
      reply(200, {
        ...responseOf('noMarket'),
        uniqueCandidates: ['Ventor', 'Andvarius', 'Polcirkeln', 'Dream Fragments'],
        candidatePrices: [
          { name: 'Dream Fragments', amount: 1212.3, unit: 'divine', from: true },
          { name: 'Andvarius', amount: 1.1, unit: 'exalted', linesVary: true },
        ],
      }),
    );

    const buttons = drawn.findAll('.ew-candidate');
    expect(buttons.map((b) => b.text())).toEqual([
      'Dream Fragments from 1,212.3 divine',
      'Andvarius about 1.1 exalted',
      'Ventor',
      'Polcirkeln',
    ]);
    expect(drawn.get('.ew-candidates-source').text()).toBe('poe.ninja prices, once identified');
    const price = drawn.get('.ew-candidate-price');
    expect(price.classes()).toEqual(
      expect.arrayContaining(['tabular-nums', 'text-muted-foreground']),
    );
    // No candidate's price is the item's: nothing large, nothing to copy.
    expect(drawn.findAll('.ew-headline, .ew-amount')).toHaveLength(0);

    await price.trigger('click');
    await buttons[2]?.trigger('click');
    expect(drawn.emitted('pick')).toEqual([['Dream Fragments'], ['Ventor']]);
  });

  it("poe.ninja's line of an unlisted unique is a detail under the reason, never a headline or an amount to copy", () => {
    const { warnings } = CASES.noMarket;
    const line = 'poe.ninja prices it at 2.1 exalted, from 3815 listings';
    const drawn = render(reply(200, { ...CASES.noMarket, warnings: [...warnings, line] }));

    expect(drawn.findAll('.ew-warnings li').map((li) => li.text())).toEqual([...warnings, line]);
    expect(drawn.findAll('.ew-headline, .ew-amount')).toHaveLength(0);
  });

  it("main's 502 daemon unavailable is fault with the daemon's start reason (AC25)", () => {
    const reason = 'daemon unavailable: daemon.port-in-use: 127.0.0.1:17860';
    const down = render(reply(502, { ok: false, error: reason }));

    expect(down.classes()).toContain('ew-view-fault');
    expect(down.get('.ew-detail').text()).toBe(reason);
  });

  // Every cause of each reason (review W1): S4's run (the site's 502, an archive refusal, a thrown run), the route's
  // missing game data, a refused cookie, no cookie, the trade module off. The sentence comes from the reason alone, so
  // it must hold for every one of them; the daemon's text under it names the cause.
  const UPSTREAM_LINE = 'The price check broke off: try again in a moment.';
  const SESSION_LINE =
    'The trade site is under maintenance, your login there has ended, or trade is switched off: check Configure, from the tray icon.';
  const SESSION_TITLE =
    'Open the trade site in your browser: if a search works there, log in again in Configure, Trade session; if it does not, it is maintenance, so wait.';

  it.each([
    {
      cause: 'the site answered 502',
      status: 502,
      reason: 'upstream',
      error: 'the call failed (http): HTTP 502',
    },
    {
      cause: 'an archive refusal',
      status: 502,
      reason: 'upstream',
      error: 'the call was refused (archive-down): no archive',
    },
    { cause: 'a thrown run', status: 502, reason: 'upstream', error: 'the run failed: boom' },
    { cause: 'missing game data', status: 502, reason: 'upstream', error: 'game data: no core' },
    {
      cause: 'the site answered 403',
      status: 503,
      reason: 'session-refused',
      error: 'trade2 answered 403: Forbidden',
    },
    {
      cause: 'no cookie',
      status: 503,
      reason: 'session-refused',
      error: 'the call was refused (no-session): no cookie',
    },
    {
      cause: 'the trade module off',
      status: 503,
      reason: 'session-refused',
      error: 'the trade module is off',
    },
  ])(
    '$cause: the reason sentence, the daemon text muted under it, the check only on a session refusal (PROPOSED 11.12.2026)',
    ({ status, reason, error }) => {
      const panel = render(reply(status, { ok: false, reason, error }));

      expect(panel.classes()).toContain('ew-view-refused');
      const line = panel.get('.ew-refused');
      expect(line.text()).toBe(reason === 'upstream' ? UPSTREAM_LINE : SESSION_LINE);
      expect(line.attributes('title')).toBe(reason === 'upstream' ? undefined : SESSION_TITLE);
      expect(panel.get('.ew-refused-detail').text()).toBe(error);
    },
  );
});

describe('information range', () => {
  it('the reason sits on its own line under the range, and a warning equal to the reason is not printed twice', () => {
    const reason = CASES.staleBand.shown.info.reason;
    const panel = render(
      reply(200, { ...CASES.staleBand, warnings: [reason, 'the base is rare'] }),
    );
    expect(panel.get('.ew-info-range').text()).toBe('40');
    expect(panel.get('.ew-info-range').find('.ew-reason').exists()).toBe(false);
    expect(panel.get('.ew-info .ew-reason').text()).toBe(reason);
    expect(panel.findAll('.ew-warnings li').map((li) => li.text())).toEqual(['the base is rare']);

    const only = render(reply(200, { ...CASES.staleBand, warnings: [reason] }));
    expect(only.find('.ew-warnings').exists()).toBe(false);
  });

  it('a thin anchor (D-173) names its identical listings and the similar items beside them, never a range of the asks', () => {
    const panel = render(reply(200, CASES.thinAnchor));
    expect(panel.classes()).toContain('ew-view-insufficient');
    expect(panel.find('.ew-price').exists()).toBe(false);
    expect(panel.find('.ew-info-range').exists()).toBe(false);
    expect(panel.get('.ew-info-asks').text()).toBe('2 identical listings: 40, 44 exalted');
    expect(panel.get('.ew-info-similar').text()).toBe('similar items: 8.8 – 10 exalted');
    expect(panel.get('.ew-info .ew-reason').text()).toBe(CASES.thinAnchor.shown.info.reason);
    expect(panel.find('.ew-warnings').exists()).toBe(false);

    const one = render(
      reply(200, {
        ...CASES.thinAnchor,
        shown: { ...CASES.thinAnchor.shown, info: { ...CASES.thinAnchor.shown.info, asks: [40] } },
      }),
    );
    expect(one.get('.ew-info-asks').text()).toBe('1 identical listing: 40 exalted');

    // Each line reads in its own unit: an ask of 4.9 divine beside a similar band of 3 to 4 exalted.
    const split = render(
      reply(200, {
        ...CASES.thinAnchor,
        shown: {
          ...CASES.thinAnchor.shown,
          unit: 'divine',
          info: { ...CASES.thinAnchor.shown.info, low: 3, high: 4, unit: 'exalted', asks: [4.9] },
        },
      }),
    );
    expect(split.get('.ew-info-asks').text()).toBe('1 identical listing: 4.9 divine');
    expect(split.get('.ew-info-similar').text()).toBe('similar items: 3 – 4 exalted');
  });

  it('a click on an identical ask or a similar-items end copies it', async () => {
    const write = vi.fn<(text: string) => Promise<void>>(async () => Promise.resolve());
    vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(write);
    const panel = render(reply(200, CASES.thinAnchor));
    await panel.findAll('.ew-info-ask')[1]?.trigger('click');
    await panel.get('.ew-info-similar-low').trigger('click');
    expect(write.mock.calls.map(([text]) => text)).toEqual(['44 exalted', '8.8 exalted']);

    // The similar band copies in its own unit, the asks in the answer's.
    const split = render(
      reply(200, {
        ...CASES.thinAnchor,
        shown: {
          ...CASES.thinAnchor.shown,
          unit: 'divine',
          info: { ...CASES.thinAnchor.shown.info, low: 3, high: 4, asks: [4.9] },
        },
      }),
    );
    await split.get('.ew-info-ask').trigger('click');
    await split.get('.ew-info-similar-high').trigger('click');
    expect(write.mock.calls.slice(2).map(([text]) => text)).toEqual(['4.9 divine', '4 exalted']);
  });
});

describe('copied mark', () => {
  it('names the copied text, clears when a new answer arrives, and shows an auto-copy the wrapper reports', async () => {
    const ok = reply(200, responseOf('ringExalted'));
    const outcome = {
      view: reduceAnswer(ok),
      reply: ok,
      canRefresh: canRefresh(ok),
      progress: null,
    };
    const panel = mount(PriceBlock, { props: { unitName: same, outcome } });
    vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    await panel.get('.ew-price').trigger('click');
    await vi.runAllTimersAsync();
    expect(panel.get('.ew-copy-mark').text()).toBe('copied 40 exalted');

    await panel.setProps({
      outcome: { view: 'running', reply: null, canRefresh: false, progress: null },
    });
    expect(panel.find('.ew-copy-mark').exists()).toBe(false);

    await panel.setProps({ outcome, autoCopied: '40 exalted' });
    expect(panel.get('.ew-copy-mark').text()).toBe('copied 40 exalted');
    expect(panel.get('.ew-copy-mark').classes()).toContain('ew-copied');

    await panel.setProps({ outcome: { ...outcome }, autoCopied: null });
    expect(panel.find('.ew-copy-mark').exists()).toBe(false);
  });

  it('a click whose write settles after a new answer arrived marks nothing', async () => {
    const ok = reply(200, responseOf('ringExalted'));
    const outcome = {
      view: reduceAnswer(ok),
      reply: ok,
      canRefresh: canRefresh(ok),
      progress: null,
    };
    const panel = mount(PriceBlock, { props: { unitName: same, outcome } });
    let settle = (): void => undefined;
    vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(async () => {
      const { promise, resolve } = Promise.withResolvers<undefined>();
      settle = () => {
        resolve(undefined);
      };
      return promise;
    });
    await panel.get('.ew-price').trigger('click');
    await vi.runAllTimersAsync();
    await panel.setProps({ outcome: { ...outcome } });
    settle();
    await vi.runAllTimersAsync();
    expect(panel.find('.ew-copy-mark').exists()).toBe(false);
  });
});

describe('click to copy', () => {
  it('a click on an amount calls navigator.clipboard.writeText with it and marks it copied, and a rejected write marks it failed', async () => {
    const panel = render(
      reply(200, {
        ...RING_EXALTED,
        shown: { ...RING_EXALTED.shown, band: { low: 38, high: 44 } },
      }),
    );
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    await panel.get('.ew-price').trigger('click');
    await vi.runAllTimersAsync();
    expect(write).toHaveBeenCalledWith('40 exalted');
    expect(panel.get('.ew-copy-mark').classes()).toContain('ew-copied');

    write.mockRejectedValue(new Error('denied'));
    await panel.get('.ew-band-high').trigger('click');
    await vi.runAllTimersAsync();
    expect(write).toHaveBeenLastCalledWith('44 exalted');
    expect(panel.get('.ew-copy-mark').classes()).toContain('ew-failed');
    expect(panel.get('.ew-copy-mark').text()).toBe('copy failed');
  });
});
