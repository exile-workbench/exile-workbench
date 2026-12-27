// @layer module. The My Market widget over the daemon's recorded answers: the Hub's words and order, a sentence for each empty state, its reads only main's stored-row routes, on opening and every 3 min on screen, none while closed.
// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, markRaw, nextTick, reactive, ref } from 'vue';
import {
  MY_MARKET_TYPE,
  upgradeMyMarket,
  type MyMarketConfig,
  type MyMarketHost,
} from './my-market-config.ts';
import { emptyAnswer, shopAnswer, shopItems, statusAnswer } from './my-market-answer.testkit.ts';
import MyMarketWidget from './MyMarketWidget.vue';

const REFRESH_MS = 180_000;

/** EE2's Widget.vue stand-in: draws its slot. */
const Frame = defineComponent({
  props: { config: { type: Object, required: true } },
  setup:
    (_props, { slots }) =>
    () =>
      h('div', slots['default']?.()),
});

type Reply = { readonly status: number; readonly body: unknown };
type Replies = { readonly status?: Reply; readonly rows?: Reply; readonly items?: Reply };

const ok = (body: unknown): Reply => ({ status: 200, body });

const setup = async (
  replies: Replies = {},
  wants: 'show' | 'hide' = 'show',
  { flags = ['invisible-on-blur'] }: { readonly flags?: readonly string[] } = {},
) => {
  const asked: string[] = [];
  const answers = { ...replies };
  const replyTo = (path: string): Reply => {
    switch (path) {
      case '/ew/my-market':
        return answers.rows ?? ok(shopAnswer());
      case '/ew/my-market/items':
        return answers.items ?? ok(shopItems());
      default:
        return answers.status ?? ok(statusAnswer());
    }
  };
  const fetch: MyMarketHost['fetch'] = async (path, init) => {
    asked.push(`${init.method} ${path}`);
    const reply = replyTo(path.split('?')[0] ?? '');
    return Promise.resolve({
      status: reply.status,
      text: async () => Promise.resolve(JSON.stringify(reply.body)),
    });
  };
  const config: MyMarketConfig & { wmWants: 'show' | 'hide' } = reactive({
    wmId: 8,
    wmType: 'ew-my-market',
    wmTitle: 'My Market',
    wmWants: wants,
    wmZorder: null,
    wmFlags: flags,
    anchor: { pos: 'tc', x: 50, y: 12 },
  });
  const active = ref(true);
  const wm = {
    show: vi.fn<(id: number) => void>(),
    hide: vi.fn<(id: number) => void>(),
    active,
    widgets: { value: [{ wmId: 1, wmType: 'menu' }, config] },
  };
  const wrapper = mount(MyMarketWidget, {
    props: { config, host: { fetch, frame: markRaw(Frame) } },
    global: { provide: { wm } },
  });
  await flushPromises();
  return { wrapper, asked, config, active, wm, answers };
};

const THREE_READS = [
  'GET /ew/status',
  'GET /ew/my-market?game=poe2&league=Rise%20of%20the%20Abyssal',
  'GET /ew/my-market/items?game=poe2&league=Rise%20of%20the%20Abyssal',
] as const;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('my market widget', () => {
  it("shows every listing under the Hub's groups in its order, with its name, ask, price over the band, verdict and next cut", async () => {
    const { wrapper } = await setup();

    expect(wrapper.findAll('.ew-mm-group').map((g) => g.text())).toEqual([
      'Need action 3',
      'Priced 3',
      'Thin 2',
      'Unsold 1',
      'No verdict 2',
      'Sold 1',
    ]);
    const rows = wrapper
      .findAll('.ew-mm-row')
      .map((r) => r.findAll('[role="cell"]').map((c) => c.text()));
    expect(rows).toHaveLength(12);
    expect(rows.slice(0, 3)).toEqual([
      [
        'Honour Solace of the Everlasting DawnRunemastered Expert Fortress Tower Shield',
        '1,250 ex',
        '640 ex640–900',
        'overpriced',
        'due1,125 ex',
      ],
      ['Grim BiteUltimate Leather', '9 ex', '3 ex3–5', 'overpriced', 'in 18 h8.1 ex'],
      ['Rune LoopSapphire Ring', '2 ex', '6 ex6–8.4', 'underpriced', ''],
    ]);
    const dusk = rows.find(([item = '']) => item.includes('Dusk Knuckle'));
    expect(dusk?.slice(1, 4)).toEqual(['40 ex', '22 ex35–55', 'ok']);
  });

  it('a listing with no run yet says so and shows no made-up band', async () => {
    const { wrapper } = await setup();
    const waystone = wrapper.findAll('.ew-mm-row').find((r) => r.text().includes('Waystone'));

    expect(waystone?.findAll('[role="cell"]').map((c) => c.text())).toEqual([
      'Waystone (Tier 15)',
      '1 ex',
      '—',
      'not priced yet',
      'in 47 h0.9 ex',
    ]);
  });

  it('no listing, no league and a daemon that does not answer each show one sentence and no table', async () => {
    const sentence = async (replies: Replies): Promise<string> => {
      const { wrapper } = await setup(replies);
      expect(wrapper.find('[role="table"]').exists()).toBe(false);
      const text = wrapper.find('.ew-mm-note').text();
      wrapper.unmount();
      return text;
    };
    const starting = {
      ok: false,
      error: 'The price service is starting.',
      detail: null,
      daemon: { state: 'starting', elapsedSec: 3, attempt: null, of: null },
    } as const;

    expect(await sentence({ rows: ok(emptyAnswer()) })).toBe(
      'no PoE2 listing tracked in this league',
    );
    expect(await sentence({ status: ok(statusAnswer({ poe2League: '' })) })).toBe(
      'no PoE2 league is set, pick it here: tray icon, Configure Exile Workbench...',
    );
    expect(
      await sentence({ status: { status: 502, body: { ok: false, error: 'fetch failed' } } }),
    ).toMatch(/^The price service does not answer: restart Exile Workbench if it stays so\./u);
    expect(await sentence({ status: { status: 502, body: starting } })).toMatch(
      /^The price service is starting\./u,
    );
    expect(await sentence({ rows: ok({ ok: true }) })).toMatch(/^Your listings came in a form/u);
  });

  it('it reads the stored rows on opening and every 3 min, nothing while closed, and again when reopened', async () => {
    const { asked, config } = await setup({}, 'hide');
    await vi.advanceTimersByTimeAsync(2 * REFRESH_MS);
    expect(asked).toEqual([]);

    config.wmWants = 'show';
    await flushPromises();
    expect(asked).toEqual(THREE_READS);
    await vi.advanceTimersByTimeAsync(REFRESH_MS);
    expect(asked).toEqual([...THREE_READS, ...THREE_READS]);

    config.wmWants = 'hide';
    await vi.advanceTimersByTimeAsync(3 * REFRESH_MS);
    expect(asked).toHaveLength(6);
    config.wmWants = 'show';
    await flushPromises();
    expect(asked).toHaveLength(9);
  });

  it("left open under the game it reads nothing, and back with the overlay's focus only once its answer is old", async () => {
    const { asked, active } = await setup();
    active.value = false;
    await vi.advanceTimersByTimeAsync(REFRESH_MS / 2);
    active.value = true;
    await flushPromises();
    expect(asked).toHaveLength(3);

    active.value = false;
    await vi.advanceTimersByTimeAsync(3 * REFRESH_MS);
    expect(asked).toHaveLength(3);
    active.value = true;
    await flushPromises();
    expect(asked).toHaveLength(6);
  });

  it('a failed read is asked again after 15 s, and the rows come back by themselves', async () => {
    const { wrapper, answers } = await setup({ status: { status: 502, body: {} } });
    expect(wrapper.find('.ew-mm-note').text()).toContain('asked again every 15 s');

    Object.assign(answers, { status: ok(statusAnswer()) });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(wrapper.findAll('.ew-mm-row')).toHaveLength(12);
  });

  it('Refresh reads at once, the cross closes the widget, and an unmounted widget reads no more', async () => {
    const { wrapper, asked, wm } = await setup();
    const busy = () => wrapper.findAll('button')[0]?.attributes('aria-disabled');
    expect(busy()).toBe('false');
    await wrapper.findAll('button')[0]?.trigger('click');
    expect(busy()).toBe('true');
    await flushPromises();
    expect([asked.length, busy()]).toEqual([6, 'false']);

    await wrapper.find('[aria-label="close"]').trigger('click');
    expect(wm.hide).toHaveBeenCalledExactlyOnceWith(8);
    wrapper.unmount();
    await vi.advanceTimersByTimeAsync(3 * REFRESH_MS);
    expect(asked).toHaveLength(6);
  });

  it('five presses of Refresh during one read are one read', async () => {
    const { wrapper, asked } = await setup();
    const refresh = wrapper.findAll('button')[0];
    for (let press = 0; press < 5; press += 1) {
      refresh?.element.click();
    }
    await flushPromises();
    expect(asked).toEqual([...THREE_READS, ...THREE_READS]);
  });

  it('a watch that is off is named with what it stops, over the rows and over an empty list, and never when both are on', async () => {
    const lines = async (replies: Replies): Promise<readonly string[]> => {
      const { wrapper } = await setup(replies);
      const shown = wrapper.findAll('.ew-mm-off > span').map((line) => line.text());
      wrapper.unmount();
      return shown;
    };
    const off = statusAnswer({ off: ['shop-watch-poe2', 'market-watch-poe2'] });

    expect(await lines({ status: ok(statusAnswer({ off: ['market-watch-poe2'] })) })).toEqual([
      'Market watch is off, so the listings are not priced.',
      'Turn it on in Jobs, in the Hub.',
    ]);
    expect(await lines({ status: ok(off), rows: ok(emptyAnswer()) })).toEqual([
      'Shop watch is off, so new listings are not read.',
      'Market watch is off, so the listings are not priced.',
      'Turn them on in Jobs, in the Hub.',
    ]);
    expect(await lines({})).toEqual([]);
  });

  it('closed in the middle of a read, it reads no more once that read ends', async () => {
    const { asked, config } = await setup({}, 'hide');
    config.wmWants = 'show';
    await nextTick();
    expect(asked).toEqual(THREE_READS.slice(0, 1));
    config.wmWants = 'hide';
    await flushPromises();
    await vi.advanceTimersByTimeAsync(3 * REFRESH_MS);
    expect(asked).toEqual(THREE_READS);
  });

  it('closed and opened again at once, it reads at once', async () => {
    const { asked, config } = await setup();
    config.wmWants = 'hide';
    await flushPromises();
    config.wmWants = 'show';
    await flushPromises();
    expect(asked).toHaveLength(6);
  });

  it('a widget of a new config, deleted in its first session, stays deleted on the next load', async () => {
    const { wm } = await setup();
    const left = wm.widgets.value
      .filter((w) => w.wmType !== MY_MARKET_TYPE)
      .map((w): Record<string, unknown> => ({ ...w }));
    upgradeMyMarket({ widgets: left });
    expect(left.map((w) => w['wmType'])).toEqual(['menu']);
  });

  it("a widget made with the menu's Add opens itself", async () => {
    const { wm, config } = await setup({}, 'hide', { flags: ['uninitialized'] });
    expect(wm.show).toHaveBeenCalledExactlyOnceWith(8);
    expect(config.wmFlags).toEqual(['invisible-on-blur']);
  });
});
