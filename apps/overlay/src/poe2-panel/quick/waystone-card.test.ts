// @layer module. S20 R32, AC26, AC27: the quick widget with a copied waystone: the price stands while the danger is still out, each state is one sentence, an older answer is never drawn, and no other item asks.
// @vitest-environment happy-dom
import { flushPromises } from '@vue/test-utils';
import type { WaystoneDanger } from '@exile-workbench/contracts/pob';
import { describe, expect, it, vi } from 'vitest';
import { AT, ITEM, priceCalls, setup } from './quick-widget.testkit.ts';

const waystone = (name: string): string =>
  `Item Class: Waystones\nRarity: Rare\n${name}\nWaystone (Tier 15)\n--------\nItem Level: 80`;

type Reply = { readonly status: number; readonly text: () => Promise<string> };

const replyOf = (status: number, body: unknown): Reply => ({
  status,
  text: async () => Promise.resolve(JSON.stringify(body)),
});

const OK = {
  status: 'ok',
  build: { name: 'Oracle, Comet', level: 92, importedAt: '2026-12-24T07:00:00.000Z' },
  modifiers: [
    {
      kind: 'measured',
      line: '28(26-30)% increased Monster Damage',
      ...{ hitsLostPct: 26.1, damageLostPct: 0, recoveryLostPct: 0 },
    },
    { kind: 'not-measured', line: 'Monsters fire 2 additional Projectiles' },
  ],
  whole: { hitsLostPct: 26.1, damageLostPct: 0, unmeasured: 1 },
} as const satisfies WaystoneDanger;

/** The widget with every danger ask held until the test answers it, the price answering as ever. */
const rig = (game: 'poe1' | 'poe2' = 'poe2') => {
  const world = setup(game);
  const price = world.fetch.getMockImplementation();
  const asks: {
    readonly body: string | undefined;
    readonly signal: AbortSignal | undefined;
    readonly answer: (reply: Reply) => void;
    readonly fail: (error: Error) => void;
  }[] = [];
  world.fetch.mockImplementation(async (path, init) => {
    if (path !== '/ew/waystone') {
      return price?.(path, init) ?? replyOf(404, {});
    }
    const held = Promise.withResolvers<Reply>();
    asks.push({
      body: init.body,
      signal: init.signal,
      answer: held.resolve,
      fail: held.reject,
    });
    return held.promise;
  });
  const copy = async (clipboard: string): Promise<void> => {
    world.emit({ target: 'price-suggest-quick', clipboard, position: AT });
    await flushPromises();
  };
  const card = (): string | null => {
    const found = world.wrapper.find('.ew-waystone');
    return found.exists() ? found.text() : null;
  };
  return { ...world, asks, copy, card };
};

describe('a waystone in the quick widget', () => {
  it('has its price drawn and copied while its danger is still out, then the rows', async () => {
    const { host, fetch, wrapper, asks, copy, card } = rig();
    await copy(waystone('Dire Route'));

    expect(priceCalls(fetch)).toHaveLength(1);
    expect(wrapper.get('.ew-headline').text()).toBe('40');
    expect(host.setClipboard).toHaveBeenCalledWith('40 exalted');
    expect(card()).toBe('Measuring what it does to your build...');
    expect(asks.map(({ body }) => body)).toEqual([
      JSON.stringify({ itemText: waystone('Dire Route') }),
    ]);

    asks[0]?.answer(replyOf(200, OK));
    await flushPromises();
    const rows = wrapper
      .findAll('.ew-ws-row')
      .map((row) =>
        row.findAll('[role="cell"]').map((cell) => cell.text().replaceAll(/\s+/gu, ' ')),
      );
    expect(rows).toEqual([
      ['Whole map 1 not measured is left out', 'deadly −26%', '0%'],
      ['28% increased Monster Damage', 'deadly −26%', ''],
      ['Monsters fire 2 additional Projectiles', 'not measured'],
    ]);
    expect(wrapper.get('.ew-headline').text()).toBe('40');
    wrapper.unmount();
  });

  it('says at a figure that it is the least a curse costs', async () => {
    const { wrapper, asks, copy } = rig();
    await copy(waystone('Dire Route'));
    const [first, ...others] = OK.modifiers;
    const modifiers = [{ ...first, atLeast: true }, ...others];
    asks[0]?.answer(replyOf(200, { ...OK, modifiers }));
    await flushPromises();
    const cells = wrapper
      .findAll('.ew-ws-row')[1]
      ?.findAll('[role="cell"]')
      .map((cell) => cell.text().replaceAll(/\s+/gu, ' '));

    expect(cells).toEqual(['28% increased Monster Damage', 'deadly −26% at least', '']);
    wrapper.unmount();
  });

  it('S40 R31: stands on the held build and follows the character once it is imported anew', async () => {
    vi.useFakeTimers();
    const { wrapper, asks, copy, card } = rig();
    await copy(waystone('Dire Route'));
    asks[0]?.answer(replyOf(200, { ...OK, build: { ...OK.build, level: 65, refresh: 'running' } }));
    await flushPromises();
    expect(card()).toContain('level 65');

    await vi.advanceTimersByTimeAsync(3000);
    expect(asks.map(({ body }) => body)).toEqual([asks[0]?.body, asks[0]?.body]);
    expect(card()).toContain('level 65');
    asks[1]?.answer(replyOf(200, OK));
    await flushPromises();
    expect(card()).toContain('level 92');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(asks).toHaveLength(2);

    await copy(waystone('Bleak Path'));
    asks[2]?.answer(replyOf(200, { ...OK, build: { ...OK.build, refresh: 'running' } }));
    await flushPromises();
    wrapper.unmount();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(asks).toHaveLength(3);
    vi.useRealTimers();
  });

  it('drops the older answer once another waystone is copied', async () => {
    const { wrapper, asks, copy, card } = rig();
    await copy(waystone('Dire Route'));
    await copy(waystone('Bleak Path'));

    expect(asks.map(({ signal }) => signal?.aborted)).toEqual([true, false]);
    asks[1]?.answer(replyOf(200, { status: 'unidentified' }));
    await flushPromises();
    asks[0]?.answer(replyOf(200, OK));
    await flushPromises();
    expect(card()).toBe('Identify the waystone to see what it does to the build.');
    wrapper.unmount();
  });

  it('ends its ask when another item is copied or the widget goes', async () => {
    const { wrapper, asks, copy, card } = rig();
    await copy(waystone('Dire Route'));
    await copy(ITEM);
    expect([card(), asks[0]?.signal?.aborted]).toEqual([null, true]);

    await copy(waystone('Bleak Path'));
    wrapper.unmount();
    expect(asks[1]?.signal?.aborted).toBe(true);
  });

  it('is not asked about for another item, nor by the PoE1 widget', async () => {
    const poe2 = rig();
    await poe2.copy(ITEM);
    const poe1 = rig('poe1');
    await poe1.copy(waystone('Dire Route'));

    expect([poe2, poe1].map(({ asks, card }) => [asks.length, card()])).toEqual([
      [0, null],
      [0, null],
    ]);
    poe2.wrapper.unmount();
    poe1.wrapper.unmount();
  });

  it.each([
    {
      name: 'a daemon that does not answer',
      reply: replyOf(502, { ok: false, error: 'ECONNREFUSED' }),
      text: /^The price service does not answer/u,
    },
    {
      name: 'a refusal',
      reply: replyOf(500, { code: 'internal_error', message: 'x' }),
      text: /^It could not be measured\. Copy the waystone again\.$/u,
    },
    {
      name: 'an answer of another shape',
      reply: replyOf(200, { status: 'later' }),
      text: /^It could not be measured\. Copy the waystone again\.$/u,
    },
  ])('$name is one sentence', async ({ reply, text }) => {
    const { wrapper, asks, copy, card } = rig();
    await copy(waystone('Dire Route'));
    asks[0]?.answer(reply);
    await flushPromises();

    expect(card()).toMatch(text);
    wrapper.unmount();
  });

  it('a fetch that fails is one sentence, and nothing is thrown at the page', async () => {
    const thrown = vi.fn();
    globalThis.addEventListener('unhandledrejection', thrown);
    const { wrapper, asks, copy, card } = rig();
    await copy(waystone('Dire Route'));
    asks[0]?.fail(new TypeError('Failed to fetch'));
    await flushPromises();

    expect(card()).toMatch(/^The price service does not answer/u);
    expect(thrown).not.toHaveBeenCalled();
    globalThis.removeEventListener('unhandledrejection', thrown);
    wrapper.unmount();
  });
});
