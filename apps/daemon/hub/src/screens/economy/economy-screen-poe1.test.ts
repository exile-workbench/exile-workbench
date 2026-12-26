// @layer module. S31 R9, R4 (the screen): Economy under PoE1 sends its game, re-reads on a switch, paints no ex unit, the PoE1 texts and the footer.
// @vitest-environment happy-dom
import type { EconomyAnswer } from '@exile-workbench/contracts';
import { RangeSlider } from '@exile-workbench/ui/components/range-slider';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDaemon, ok, type Reply } from '../../hub-daemon.testing.ts';
import { HUB_DEPS } from '../../shell/deps.ts';
import { useHubGame } from '../../shell/game.ts';
import EconomyScreen from './EconomyScreen.vue';

const T0 = 1_800_000_000_000;
const FOOTER = 'PoE1 lines carry no listing count';

const ready = (game: 'poe1' | 'poe2'): unknown => ({
  ok: true,
  league: game === 'poe1' ? 'Mercenaries' : 'Standard',
  state: 'ready',
  pass: { id: 7, ts: T0, downloadedMs: T0 - 60_000 },
  divineChaos: 200,
  exaltedChaos: game === 'poe1' ? null : 0.5,
  categories: [{ category: game === 'poe1' ? 'DivinationCard' : 'SoulCores', lines: 1, thin: 0 }],
  matched: 1,
  rows: [
    {
      category: game === 'poe1' ? 'DivinationCard' : 'SoulCores',
      name: game === 'poe1' ? 'The Doctor' : 'Soul Core of Cholotl',
      variant: null,
      chaos: 400,
      last7Pct: null,
      series: [],
      thin: false,
    },
  ],
});

const empty = (state: EconomyAnswer['state']): unknown => ({
  ok: true,
  league: state === 'no-league' ? null : 'Mercenaries',
  state,
  pass: null,
  divineChaos: null,
  exaltedChaos: null,
  categories: [],
  matched: 0,
  rows: [],
});

const gameOfPath = (path: string): 'poe1' | 'poe2' =>
  path.includes('?game=poe1&') ? 'poe1' : 'poe2';

const mounted = async (
  game: 'poe1' | 'poe2',
  answer: (path: string) => Reply | Promise<Reply> = (path) => ok(ready(gameOfPath(path))),
) => {
  const { deps, paths, resync } = fakeDaemon(answer);
  const wrapper = mount(EconomyScreen, {
    props: { game, query: {} },
    global: { provide: { [HUB_DEPS]: deps } },
    attachTo: document.body,
  });
  await flushPromises();
  return { wrapper, paths, resync };
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  window.location.hash = '#/market/economy';
  // The page route is module-level: settle it now, or the previous test's query lands after this mount.
  window.dispatchEvent(new HashChangeEvent('hashchange'));
  window.localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('EconomyScreen per game', () => {
  it('mounted with poe1 it reads lines?game=poe1 on the walk and the poll, paints the price in div, no ex unit and the footer', async () => {
    const { wrapper, paths, resync } = await mounted('poe1');
    resync();
    await flushPromises();
    expect(paths).toHaveLength(2);
    expect(paths.every((p) => p.startsWith('/hub/data/economy/lines?game=poe1&'))).toBe(true);
    expect(wrapper.text()).toContain('The Doctor');
    expect(wrapper.text()).toContain('1 div = 200 c');
    expect(wrapper.text()).toContain('2 div');
    expect(wrapper.text()).toContain(FOOTER);
    const units = wrapper.findAll('button').filter((b) => ['div', 'ex', 'c'].includes(b.text()));
    expect(units.map((b) => b.text())).toEqual(['div', 'c']);
    expect(units.map((b) => b.attributes('disabled'))).toEqual([undefined, undefined]);
    wrapper.unmount();
  });

  it('mounted with poe2 no path holds a game key and no footer shows', async () => {
    const { wrapper, paths } = await mounted('poe2');
    expect(paths).toHaveLength(1);
    expect(paths.filter((p) => p.includes('game='))).toEqual([]);
    expect(wrapper.text()).not.toContain(FOOTER);
    wrapper.unmount();
  });

  it('a switch drops the old rows, rail and league, resets the old category and floor, re-reads once and never paints a late answer of the old game', async () => {
    window.location.hash = '#/market/economy?game=poe2&category=SoulCores&min=3';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    const late = Promise.withResolvers<Reply>();
    const held = Promise.withResolvers<Reply>();
    const answers: (Reply | Promise<Reply>)[] = [ok(ready('poe2')), late.promise, held.promise];
    const { wrapper, paths, resync } = await mounted(
      'poe2',
      async () => answers.shift() ?? ok(ready('poe1')),
    );
    expect(wrapper.text()).toContain('Soul Core of Cholotl');
    resync();
    useHubGame().setGame('poe1');
    await wrapper.setProps({ game: 'poe1' });
    expect(wrapper.text()).not.toContain('Soul');
    expect(paths).toHaveLength(3);
    expect(paths[2]).toContain('?game=poe1&sort=');
    expect(paths[2]).toContain('minChaos=0');
    expect(paths[2]).not.toContain('SoulCores');

    late.resolve(ok(ready('poe2')));
    await flushPromises();
    expect(wrapper.text()).not.toContain('Soul');
    held.resolve(ok(ready('poe1')));
    await flushPromises();
    expect(wrapper.text()).toContain('The Doctor');

    await wrapper.setProps({ game: 'poe2' });
    expect(wrapper.text()).not.toContain('The Doctor');
    expect(wrapper.text()).not.toContain(FOOTER);
    expect(paths[3]).not.toContain('game=');
    wrapper.unmount();
  });

  it('a floor still settling under PoE2 never reaches a PoE1 path', async () => {
    const { wrapper, paths } = await mounted('poe2');
    wrapper.getComponent(RangeSlider).vm.$emit('update:modelValue', [300, 400]);
    await vi.advanceTimersByTimeAsync(100);
    await wrapper.setProps({ game: 'poe1' });
    await vi.advanceTimersByTimeAsync(300);
    const poe1 = paths.filter((p) => p.includes('game=poe1'));
    expect(poe1).toHaveLength(1);
    expect(poe1[0]).toContain('minChaos=0');
    wrapper.unmount();
  });

  it("each game keeps its own unit: PoE2's stored ex is no PoE1 pick and a PoE1 pick never rewrites it", async () => {
    window.localStorage.setItem('hub-economy-poe2-unit', 'ex');
    useHubGame().setGame('poe1');
    const { wrapper } = await mounted('poe1');
    const pressed = (): string[] =>
      wrapper
        .findAll('button[data-state="on"]')
        .map((b) => b.text())
        .filter((t) => ['div', 'ex', 'c'].includes(t));
    expect(pressed()).toEqual(['div']);
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'c')
      ?.trigger('click');
    expect(pressed()).toEqual(['c']);
    expect(window.localStorage.getItem('hub-economy-poe1-unit')).toBe('c');
    expect(window.localStorage.getItem('hub-economy-poe2-unit')).toBe('ex');
    useHubGame().setGame('poe2');
    await wrapper.setProps({ game: 'poe2' });
    await flushPromises();
    expect(pressed()).toEqual(['ex']);
    expect(window.location.hash).toContain('unit=ex');
    wrapper.unmount();
  });

  it('a positive price under 0.01 div paints <0.01 div under both games', async () => {
    const cheap = (game: 'poe1' | 'poe2'): unknown => {
      const body = ready(game);
      const rows = [
        {
          category: 'Currency',
          name: 'Cheap',
          variant: null,
          chaos: 0.5,
          last7Pct: null,
          series: [],
          thin: false,
        },
      ];
      return Object.assign({}, body, { rows });
    };
    const priceOf = async (game: 'poe1' | 'poe2'): Promise<string> => {
      const { wrapper } = await mounted(game, () => ok(cheap(game)));
      const text = wrapper.findAll('[role="cell"]')[2]?.text() ?? '';
      wrapper.unmount();
      return text;
    };
    expect(await priceOf('poe1')).toBe('<0.01 div');
    expect(await priceOf('poe2')).toBe('<0.01 div');
  });

  it('no-league and unreadable name the PoE1 pass, no-pass its league', async () => {
    const textOf = async (state: EconomyAnswer['state']): Promise<string> => {
      const { wrapper } = await mounted('poe1', () => ok(empty(state)));
      const text = wrapper.text();
      wrapper.unmount();
      return text;
    };
    expect(await textOf('no-league')).toContain(
      'no PoE1 league is set, pick it here: tray icon, Configure Exile Workbench...',
    );
    expect(await textOf('unreadable')).toContain(
      'the newest PoE1 pass does not read, or carries no divine rate',
    );
    expect(await textOf('no-pass')).toContain('no poe.ninja pass is stored for Mercenaries yet');
    for (const state of ['no-league', 'unreadable', 'no-pass'] as const) {
      expect(await textOf(state), state).not.toContain(FOOTER);
    }
  });

  it('a 503 shows its text in the banner', async () => {
    const { wrapper } = await mounted('poe1', () => ({
      kind: 'refused',
      status: 503,
      error: { code: 'internal_error', message: 'PoE1 store unavailable' },
    }));
    expect(wrapper.get('[role="alert"]').text()).toContain('PoE1 store unavailable');
    wrapper.unmount();
  });
});
