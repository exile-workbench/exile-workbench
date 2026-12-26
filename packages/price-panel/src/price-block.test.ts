// @layer unit. S21 R22-R30, R33, AC17-AC24: the block's DOM order and hook classes, the chips and the cached source,
// the provisional and its auto-copy, the other unit, the market strip, the steps, the progress row and its countdown,
// and the limit strip, over hand-built outcomes and a fake adapter on fake time.
// @vitest-environment happy-dom
// lift-verified 2026-11-28 max-lines fires without it (the eight AC cases share one answer, one status and one host)
/* eslint-disable max-lines -- AC17-AC24 are one block's cases over one written-out answer; a second file would copy it */
import type { PriceProgress, PriceRequest, PriceStep, Status } from '@exile-workbench/contracts';
import { badgeVariants } from '@exile-workbench/ui/recipes';
import { mount, type DOMWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PriceBlock from './PriceBlock.vue';
import PriceCheck from './PriceCheck.vue';
import { clipboardWrites } from './clipboard.testkit.ts';
import type { DoorFetch, PanelHost, PriceGameAdapter, ProgressEvent } from './adapter.ts';
import type { PriceReply } from './panel-state.ts';
import type { DoorOutcome } from './price-door.ts';
import { RING } from './ring-answer.testkit.ts';

const ASK = '0123456789abcdef';

const step = (index: number, over: Partial<PriceStep>): PriceStep => ({
  index,
  kind: 'search',
  mods: null,
  total: null,
  dropped: null,
  softened: null,
  factor: null,
  verdict: null,
  ...over,
});

const STEPS = [
  step(1, { kind: 'search', total: 4 }),
  step(2, { kind: 'drop', dropped: ['+# to Life'], verdict: 'thin' }),
  step(3, { kind: 'search', total: 22 }),
] as const;

/** The ring with every S21 member set. */
const FULL = {
  ...RING,
  cached: true,
  ageMinutes: 5,
  cachedFrom: 'quick',
  // A cached answer spends nothing (the contract's rule).
  spend: { searches: 0, fetches: 0 },
  facts: {
    droppedMods: ['+# to Life'],
    loweredMins: true,
    soften: null,
    relaxedIdentity: [],
    medianAgeDays: 1.4,
    freshCount: 9,
    stale: true,
    priceFixing: false,
    populationSwap: null,
  },
  steps: STEPS,
  shown: {
    ...RING.shown,
    alt: { amount: 0.3, unit: 'divine' },
    market: { asks: 41, comparables: 20, outliers: 2, own: 1 },
  },
} as const;

const replyOf = (answer: object, httpStatus = 200): PriceReply => ({
  kind: 'answer',
  httpStatus,
  text: JSON.stringify(answer),
});

const settled = (answer: object, view: DoorOutcome['view'] = 'ok'): DoorOutcome => ({
  view,
  reply: replyOf(answer),
  canRefresh: false,
  progress: null,
});

const progressOf = (over: Partial<PriceProgress>): PriceProgress => ({
  ask: ASK,
  phase: 'searching',
  search: { n: 2, of: 5 },
  wait: null,
  provisional: null,
  ...over,
});

const running = (progress: PriceProgress | null): DoorOutcome => ({
  view: 'running',
  reply: null,
  canRefresh: false,
  progress,
});

const same = (unit: string): string => unit;

const status = (searchUsed: number): Status => ({
  ok: true,
  version: '0.1.0',
  revision: '1638d16',
  protocol: 1,
  uptimeMs: 360000,
  ready: true,
  config: { port: 17860, poe2League: 'Standard', accountName: '' },
  session: true,
  store: null,
  modules: [],
  workers: [],
  ninja: null,
  liquidity: null,
  budget: {
    identity: 'workbench',
    families: {
      search: {
        windows: [{ max: 5, periodSec: 10, used: searchUsed, rule: 'Ip', backgroundMax: 3 }],
        queued: 0,
        gatedMs: 0,
        spend: {},
        tooManyRequests: 0,
        foreignSpend: 0,
        nextSlotMs: 4200,
      },
    },
    backgroundSearches: { max: 8, periodSec: 3600, used: 0, reserved: 0, resetMs: 0 },
    incidents: [],
    persisted: { lastStoredMs: null, consecutiveFailures: 0 },
    guard: { verdict: 'allow', atMs: null },
  },
  paused: null,
  game: { running: null, reportedAtMs: null },
  contracts: { violations: {} },
});

const flush = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
};

/** The hook classes of the block's rows, in DOM order. */
const ROWS = [
  'ew-status',
  'ew-progress',
  'ew-shown',
  'ew-band',
  'ew-strip',
  'ew-details',
  'ew-steps',
  'ew-limits',
] as const;
const ROW_SELECTOR = ROWS.map((r) => `.${r}`).join(', ');
const rowOrder = (rows: readonly DOMWrapper<Element>[]): string[] =>
  rows.map((el) => ROWS.find((r) => el.classes().includes(r)) ?? '?');

// Vue's mount and the block's intervals run on fake time in the unit layer.
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('block order', () => {
  it('status, progress, shown, band, strip, details, steps and limits in DOM order, every S20 hook class on its element, and an answer without the new members draws none of them', async () => {
    const fetch: DoorFetch = async () =>
      Promise.resolve({
        status: 200,
        text: async () => Promise.resolve(JSON.stringify(status(1))),
      });
    const provisional = { ...RING.shown, info: null, market: FULL.shown.market } as const;
    const busy = mount(PriceBlock, {
      props: {
        outcome: running(progressOf({ provisional, wait: { family: 'search', ms: 5000 } })),
        unitName: same,
        limitsFetch: fetch,
      },
    });
    await flush();
    const full = mount(PriceBlock, { props: { outcome: settled(FULL), unitName: same } });
    const plain = mount(PriceBlock, { props: { outcome: settled(RING), unitName: same } });

    expect(rowOrder(busy.findAll(ROW_SELECTOR))).toEqual([
      'ew-status',
      'ew-progress',
      'ew-shown',
      'ew-band',
      'ew-strip',
      'ew-limits',
    ]);
    expect(rowOrder(full.findAll(ROW_SELECTOR))).toEqual([
      'ew-status',
      'ew-shown',
      'ew-band',
      'ew-strip',
      'ew-steps',
    ]);
    // S20 R17's hooks stay on their elements.
    expect(full.get('.ew-status .ew-view').element.tagName).toBe('SPAN');
    expect(full.get('.ew-shown button.ew-amount.ew-headline.ew-price').text()).toBe('40');
    expect(full.get('.ew-shown .ew-unit').text()).toBe('exalted');
    expect(full.get('.ew-band button.ew-band-low').text()).toBe('38');
    expect(full.get('.ew-band button.ew-band-high').text()).toBe('44');
    // S20 R25: what the check paid is a detail of its opened steps.
    expect(full.find('.ew-spend').exists()).toBe(false);
    for (const absent of ['.ew-strip', '.ew-steps', '.ew-alt', '.ew-fact', '.ew-progress']) {
      expect(plain.find(absent).exists()).toBe(false);
    }
  });
});

describe('chips', () => {
  it('each R23 row shows exactly when its member is set with its text, title and tone, and the cached title names every source at 5 and 125 minutes', () => {
    const full = mount(PriceBlock, { props: { outcome: settled(FULL), unitName: same } });
    const stale = full.get('.ew-fact.ew-fact-stale');
    expect(stale.text()).toBe('old listings');
    expect(stale.attributes('title')).toBe(
      'the newest similar listings are old, so the price may be out of date',
    );
    expect(stale.classes()).toEqual(
      expect.arrayContaining(badgeVariants({ variant: 'warn' }).split(' ')),
    );
    expect(
      full.findAll('.ew-status > span, .ew-facts > span').map((s) => s.classes().at(-1)),
    ).toEqual([
      'ew-view',
      'ew-cached',
      'ew-fact-stale',
      'ew-fact-ignored',
      'ew-fact-rolls',
      'ew-fact-age',
    ]);
    expect(full.get('.ew-fact-age').text()).toBe('listed 1 day ago');
    expect(full.get('.ew-view').attributes('title')).toBeUndefined();

    const sources = [
      ['panel', 'price window'],
      ['quick', 'quick widget'],
      ['overlay', 'overlay'],
      ['market-watch', 'background price watch'],
      ['agent', 'another check'],
    ] as const;
    const titles = sources.flatMap(([from]) =>
      [5, 125].map((ageMinutes) =>
        mount(PriceBlock, {
          props: {
            outcome: settled({ ...FULL, ageMinutes, cachedFrom: from }),
            unitName: same,
          },
        })
          .get('.ew-cached')
          .attributes('title'),
      ),
    );
    expect(titles).toEqual(
      sources.flatMap(([, word]) =>
        ['5 min', '2 h'].map((age) => `priced ${age} ago by ${word}; refresh to price it again`),
      ),
    );
  });
});

/** A host whose progress events and replies the test drives; its clipboard writes are kept. */
const drivenHost = () => {
  const listeners = new Set<(event: ProgressEvent) => void>();
  const copied: string[] = [];
  const replies: { readonly ask: string | undefined; readonly answer: (text: string) => void }[] =
    [];
  const fetch: DoorFetch = async (path, init) =>
    path === '/ew/price'
      ? new Promise((resolve) => {
          replies.push({
            ask: init.headers?.['x-ew-ask'],
            answer: (text) => {
              resolve({ status: 200, text: async () => Promise.resolve(text) });
            },
          });
        })
      : Promise.resolve({ status: 503, text: async () => Promise.resolve('{}') });
  const host: PanelHost = {
    fetch,
    setClipboard: (text) => copied.push(text),
    autoCopy: () => true,
    onProgress: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const emit = (event: ProgressEvent): void => {
    for (const listener of [...listeners]) {
      listener(event);
    }
  };
  return { host, copied, replies, emit };
};

const requestOf = (): PriceRequest => ({ game: 'poe2', itemText: 'Ring', unit: 'exalted' });

describe('provisional', () => {
  it('the provisional draws the headline with its chip and copies on click with no auto-copy, and the answer replaces it and auto-copies once', async () => {
    const driven = drivenHost();
    const adapter: PriceGameAdapter = { requestOf, unitName: same, host: driven.host };
    const writes = clipboardWrites();
    const check = mount(PriceCheck, { props: { adapter, item: { itemText: 'Ring' } } });
    await flush();
    const ask = driven.replies[0]?.ask ?? '';
    const provisional = { unit: 'exalted', price: 3, band: null, info: null } as const;
    driven.emit({ seq: 1, progress: progressOf({ ask, provisional }) });
    await flush();

    expect(check.get('.ew-provisional').text()).toBe('first guess');
    expect(check.get('.ew-headline').text()).toBe('3');
    await check.get('.ew-headline').trigger('click');
    await flush();
    expect(writes).toEqual(['3 exalted']);
    expect(driven.copied).toEqual([]);

    driven.replies[0]?.answer(JSON.stringify(RING));
    await flush();
    expect(check.find('.ew-provisional').exists()).toBe(false);
    expect(check.get('.ew-headline').text()).toBe('40');
    expect(driven.copied).toEqual(['40 exalted']);
    check.unmount();
  });
});

describe('other unit', () => {
  it('ew-alt follows the unit as (0.3 divine) and copies 0.3 divine while the headline copies 40 exalted', async () => {
    const writes = clipboardWrites();
    const full = mount(PriceBlock, { props: { outcome: settled(FULL), unitName: same } });
    const alt = full.get('.ew-shown .ew-unit + span > .ew-alt');

    expect(alt.text()).toBe('(0.3 divine)');
    expect(alt.classes()).toEqual(
      expect.arrayContaining(['text-muted-foreground', 'tabular-nums']),
    );
    await alt.trigger('click');
    await full.get('.ew-headline').trigger('click');
    await flush();
    expect(writes).toEqual(['0.3 divine', '40 exalted']);
  });
});

describe('market strip', () => {
  it('four cells in order, and only comparables with null asks and zero counts', () => {
    const full = mount(PriceBlock, { props: { outcome: settled(FULL), unitName: same } });
    const thin = mount(PriceBlock, {
      props: {
        outcome: settled({
          ...RING,
          shown: { ...RING.shown, market: { asks: null, comparables: 3, outliers: 0, own: 0 } },
        }),
        unitName: same,
      },
    });

    expect(full.findAll('.ew-strip > span').map((c) => [c.classes()[0], c.text()])).toEqual([
      ['ew-strip-asks', 'market asks 41 exalted'],
      ['ew-strip-comparables', '20 similar items'],
      ['ew-strip-outliers', '2 odd prices left out'],
      ['ew-strip-own', '1 of yours left out'],
    ]);
    expect(full.get('.ew-strip-asks span').classes()).toContain('text-muted-foreground');
    expect(thin.findAll('.ew-strip > span').map((c) => c.text())).toEqual(['3 similar items']);
  });
});

describe('steps', () => {
  it('closed 3 search steps opens three rows with what the check paid under them, closes on a new outcome, and none when compact', async () => {
    const full = mount(PriceBlock, { props: { outcome: settled(FULL), unitName: same } });
    const toggle = full.get('.ew-steps-toggle');

    expect(toggle.text()).toBe('3 search steps');
    expect(toggle.attributes('aria-expanded')).toBe('false');
    expect(toggle.find('i').classes()).toEqual(['fas', 'fa-chevron-down']);
    await toggle.trigger('click');
    // Each cell is its own span, spaced by the row's gap.
    expect(
      full.findAll('.ew-step').map((r) =>
        r
          .findAll('span')
          .map((s) => s.text())
          .join(' '),
      ),
    ).toEqual(['1 search 4 listed', '2 drop −+# to Life thin', '3 search 22 listed']);
    expect(full.get('.ew-steps .ew-spend').text()).toBe('used 0 searches and 0 item reads');
    expect(full.get('.ew-steps-toggle').attributes('aria-expanded')).toBe('true');
    await full.setProps({ outcome: settled(FULL) });
    expect(full.findAll('.ew-step')).toHaveLength(0);
    const compact = mount(PriceBlock, {
      props: { outcome: settled(FULL), unitName: same, compact: true },
    });
    expect(compact.find('.ew-steps').exists()).toBe(false);
    expect(compact.get('.ew-card').classes()).toContain('p-2');
  });
});

describe('progress row', () => {
  it('step 2 of 5 and a 32 s countdown that reads 31 s after a second and drops its number at 0, with no timer left after the wait clears or unmount', async () => {
    const block = mount(PriceBlock, {
      props: {
        outcome: running(progressOf({ wait: { family: 'search', ms: 32_000 } })),
        unitName: same,
      },
    });

    expect(block.get('.ew-progress .ew-search').text()).toBe('step 2 of 5');
    expect(block.get('.ew-wait-trade').text()).toBe('waiting for trade limit 32 s');
    await vi.advanceTimersByTimeAsync(1000);
    expect(block.get('.ew-wait-trade').text()).toBe('waiting for trade limit 31 s');
    await vi.advanceTimersByTimeAsync(31_000);
    expect(block.get('.ew-wait-trade').text()).toBe('waiting for trade limit');

    await block.setProps({ outcome: running(progressOf({ wait: null })) });
    expect(block.find('.ew-wait-trade').exists()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    await block.setProps({ outcome: running(progressOf({ wait: { family: 'fetch', ms: 4000 } })) });
    expect(vi.getTimerCount()).toBe(1);
    block.unmount();
    expect(vi.getTimerCount()).toBe(0);
    expect(
      mount(PriceBlock, { props: { outcome: running(null), unitName: same } })
        .find('.ew-progress')
        .exists(),
    ).toBe(false);
  });
});

/** A main whose /ew/status answers the bank with 5 of 5 searches used, every read path kept. */
const statusMain = () => {
  const reads: string[] = [];
  const fetch: DoorFetch = async (path) => {
    reads.push(path);
    return Promise.resolve({
      status: 200,
      text: async () => Promise.resolve(JSON.stringify(status(5))),
    });
  };
  return { reads, fetch };
};

/** A budget refusal (429) whose retryAfterSec is 3. */
const tooManyOutcome = (): DoorOutcome => ({
  view: 'refused',
  reply: replyOf(
    { ok: false, error: 'the call was refused (budget)', reason: 'budget', retryAfterSec: 3 },
    429,
  ),
  canRefresh: false,
  progress: null,
});

describe('limit strip', () => {
  it('shown with one read at once and one a second while running, gone with no reads on ok, shown again on a 429', async () => {
    const { reads, fetch } = statusMain();
    const block = mount(PriceBlock, {
      props: { outcome: running(progressOf({})), unitName: same, limitsFetch: fetch },
    });
    await flush();

    expect(reads).toEqual(['/ew/status']);
    const line = block.get('.ew-limits .ew-limit');
    expect(line.text()).toBe('5 of 5 trade searches used, next in 5 s');
    expect(line.classes()).toContain('text-ew-warn');
    await vi.advanceTimersByTimeAsync(1000);
    expect(reads).toHaveLength(2);

    await block.setProps({ outcome: settled(RING) });
    await vi.advanceTimersByTimeAsync(3000);
    expect(block.find('.ew-limits').exists()).toBe(false);
    expect(reads).toHaveLength(2);

    await block.setProps({ outcome: tooManyOutcome() });
    await flush();
    expect(block.find('.ew-limits').exists()).toBe(true);
    expect(reads).toHaveLength(3);
    block.unmount();
  });

  it('a 429 with retryAfterSec 3 reads at once and once a second, then stops reading and drops the strip once the 3 s have passed', async () => {
    const { reads, fetch } = statusMain();
    const block = mount(PriceBlock, {
      props: { outcome: tooManyOutcome(), unitName: same, limitsFetch: fetch },
    });
    await flush();
    await vi.advanceTimersByTimeAsync(2000);
    expect(reads).toHaveLength(3);

    await vi.advanceTimersByTimeAsync(10_000);

    expect(reads).toHaveLength(3);
    expect(block.find('.ew-limits').exists()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    block.unmount();
  });
});
