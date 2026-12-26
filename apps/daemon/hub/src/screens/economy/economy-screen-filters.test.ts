// @layer module. S15c R19, R23, R24, R25, R30 (amended 20.12.2026): the Economy screen's search, range, category list and address over a fake HUB_DEPS.
// @vitest-environment happy-dom
import { RangeSlider } from '@exile-workbench/ui/components/range-slider';
import { flushPromises, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useHubGame } from '../../shell/game.ts';
import {
  fakeDeps,
  line,
  mountScreen,
  ok,
  openPage,
  params,
  ready,
} from './economy-screen.testing.ts';
import EconomyTable from './EconomyTable.vue';

// A step Back or a press on the nav link: the address moves under the mounted screen.
const go = async (hash: string): Promise<void> => {
  window.history.replaceState(null, '', hash);
  window.dispatchEvent(new PopStateEvent('popstate'));
  await flushPromises();
};
const pressed = async (wrapper: VueWrapper, label: string): Promise<void> => {
  const button = wrapper.findAll('button').find((b) => b.text() === label);
  if (button === undefined) {
    throw new Error(`no ${label} button`);
  }
  await button.trigger('click');
  await flushPromises();
};
const search = (wrapper: VueWrapper): string =>
  wrapper.get<HTMLInputElement>('input[type="search"]').element.value;
const lines = (from: number) => Array.from({ length: 100 }, (_, i) => line(from + i));

beforeEach(() => {
  openPage();
  window.localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('EconomyScreen filters', () => {
  it('three keystrokes 100 ms apart send one request 300 ms after the last and two range moves one request 250 ms after the second', async () => {
    const deps = fakeDeps();
    deps.queue.push(ok(ready([line(1), line(2)])));
    const wrapper = await mountScreen(deps);
    const search = wrapper.get('input[type="search"]');
    for (const text of ['o', 'or', 'orb']) {
      await search.setValue(text);
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(deps.paths).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(199);
    expect(deps.paths).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(deps.paths).toHaveLength(2);
    expect(params(deps.paths[1] ?? '').get('q')).toBe('orb');
    const range = wrapper.getComponent(RangeSlider);
    range.vm.$emit('update:modelValue', [2, 999]);
    await vi.advanceTimersByTimeAsync(100);
    range.vm.$emit('update:modelValue', [5, 999]);
    await vi.advanceTimersByTimeAsync(249);
    expect(deps.paths).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    await flushPromises();
    expect(deps.paths).toHaveLength(3);
    // The range speaks the shown unit: 5 div at 200 chaos.
    expect(range.props('label')).toBe('price, div');
    expect(params(deps.paths[2] ?? '').get('minChaos')).toBe('1000');
    wrapper.unmount();
  });

  it('the range and its fields count in the picked unit, and a pick of another unit keeps the floor', async () => {
    const deps = fakeDeps();
    deps.queue.push(ok(ready([line(0)])));
    openPage('#/market/economy?min=400');
    const wrapper = await mountScreen(deps);
    const range = wrapper.getComponent(RangeSlider);
    expect([range.props('modelValue'), range.props('max')]).toEqual([[2, 5], 5]);
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'ex')
      ?.trigger('click');
    expect(range.props('label')).toBe('price, ex');
    expect([range.props('modelValue'), range.props('max')]).toEqual([[800, 2000], 2000]);
    expect(deps.paths).toHaveLength(1);
    wrapper.unmount();
  });

  it('an empty result keeps the range as it was and Clear filters brings every line back', async () => {
    const deps = fakeDeps();
    deps.queue.push(ok(ready([line(0)])), ok(ready([])), ok(ready([line(0)])));
    const wrapper = await mountScreen(deps);
    const clear = () => wrapper.findAll('button').find((b) => b.text() === 'Clear filters');
    expect(clear()).toBeUndefined();
    await wrapper.get('input[type="search"]').setValue('nothing');
    await vi.advanceTimersByTimeAsync(300);
    const range = wrapper.getComponent(RangeSlider);
    expect([range.props('modelValue'), range.props('max')]).toEqual([[0, 5], 5]);
    expect(wrapper.text()).toContain('no lines match this filter');
    await clear()?.trigger('click');
    await vi.advanceTimersByTimeAsync(300);
    expect(params(deps.paths.at(-1) ?? '').get('q')).toBeNull();
    expect(wrapper.text()).toContain('Line 0');
    expect(wrapper.get<HTMLInputElement>('input[type="search"]').element.value).toBe('');
    wrapper.unmount();
  });

  it('a floor kept in chaos reads in the shown unit to the hundredth, not with every digit', async () => {
    const deps = fakeDeps();
    deps.queue.push(ok(ready([line(0)])));
    openPage('#/market/economy?min=333');
    const wrapper = await mountScreen(deps);
    expect(wrapper.getComponent(RangeSlider).props('modelValue')).toEqual([1.67, 5]);
    wrapper.unmount();
  });

  it('a cap over the loaded lines reads on until a line under it or the last page shows', async () => {
    const deps = fakeDeps();
    deps.queue.push(
      ok(
        ready(
          Array.from({ length: 100 }, (_, i) => line(i)),
          101,
        ),
      ),
      ok(ready([line(999)], 101)),
    );
    openPage('#/market/economy?max=10');
    const wrapper = await mountScreen(deps);
    await flushPromises();
    expect(deps.paths.map((p) => params(p).get('offset'))).toEqual(['0', '100']);
    expect(wrapper.text()).toContain('Line 999');
    expect(wrapper.text()).not.toContain('no lines match');
    wrapper.unmount();
  });

  it('the block, the words, the range and the sort stay in the address and come back with it', async () => {
    const wrapper = await mountScreen(fakeDeps());
    await wrapper.get('input[type="search"]').setValue('orb');
    await vi.advanceTimersByTimeAsync(300);
    wrapper.getComponent(EconomyTable).vm.$emit('sort', 'name');
    wrapper.unmount();
    expect(window.location.hash).toContain('q=orb');
    expect(window.location.hash).toContain('sort=name');
    expect(window.location.hash).toContain('dir=asc');

    openPage(`${window.location.hash}&category=Runes&min=3`);
    const deps = fakeDeps();
    const again = await mountScreen(deps);
    expect(deps.paths[0]).toBe(
      '/hub/data/economy/lines?category=Runes&q=orb&sort=name&dir=asc&limit=100&offset=0&minChaos=3',
    );
    expect(again.get<HTMLInputElement>('input[type="search"]').element.value).toBe('orb');
    again.unmount();
  });

  it('a floor set in one unit keeps its worth when another unit is picked before it settles, and the cap stays off', async () => {
    const deps = fakeDeps();
    deps.queue.push(ok(ready([line(0)])));
    const wrapper = await mountScreen(deps);
    wrapper.getComponent(RangeSlider).vm.$emit('update:modelValue', [2, 5]);
    await vi.advanceTimersByTimeAsync(100);
    await pressed(wrapper, 'ex');
    expect(wrapper.getComponent(RangeSlider).props('modelValue')).toEqual([800, 2000]);
    await vi.advanceTimersByTimeAsync(250);
    expect(params(deps.paths.at(-1) ?? '').get('minChaos')).toBe('400');
    expect(window.location.hash).toContain('min=400');
    expect(window.location.hash).not.toContain('max=');
    wrapper.unmount();
  });

  it('a dearer line arriving before the floor settles sets no cap', async () => {
    const deps = fakeDeps();
    deps.queue.push(ok(ready([line(500)])), ok(ready([line(0), line(500)])));
    const wrapper = await mountScreen(deps);
    expect(wrapper.getComponent(RangeSlider).props('max')).toBe(2.5);
    wrapper.getComponent(RangeSlider).vm.$emit('update:modelValue', [1, 2.5]);
    deps.resync();
    await flushPromises();
    expect(wrapper.getComponent(RangeSlider).props('max')).toBe(5);
    await vi.advanceTimersByTimeAsync(250);
    expect(window.location.hash).toContain('min=200');
    expect(window.location.hash).not.toContain('max=');
    wrapper.unmount();
  });

  it('the search field follows the address over Back, and a text still settling never overwrites it', async () => {
    openPage('#/market/economy?q=orb');
    const wrapper = await mountScreen(fakeDeps());
    await go('#/market/economy');
    expect(search(wrapper)).toBe('');
    await wrapper.get('input[type="search"]').setValue('late');
    await go('#/market/economy?q=rune');
    await vi.advanceTimersByTimeAsync(400);
    expect(search(wrapper)).toBe('rune');
    expect(window.location.hash).toContain('q=rune');
    wrapper.unmount();
  });

  it('a search and a block longer than the route takes are cut, and a refused read keeps the way to clear them', async () => {
    openPage(`#/market/economy?q=${'x'.repeat(150)}&category=${'c'.repeat(90)}`);
    const deps = fakeDeps();
    deps.queue.push(
      { kind: 'refused', status: 400, error: { code: 'bad_request', message: 'no such block' } },
      ok(ready([line(0)])),
    );
    const wrapper = await mountScreen(deps);
    expect(params(deps.paths[0] ?? '').get('q')).toHaveLength(100);
    expect(params(deps.paths[0] ?? '').get('category')).toHaveLength(64);
    expect(search(wrapper)).toHaveLength(100);
    await pressed(wrapper, 'Clear filters');
    expect(params(deps.paths.at(-1) ?? '').get('q')).toBeNull();
    expect(params(deps.paths.at(-1) ?? '').get('category')).toBeNull();
    expect(wrapper.text()).toContain('Line 0');
    wrapper.unmount();
  });

  it('a failed search says only that it failed, and its Retry walks from the first page to the last', async () => {
    const deps = fakeDeps();
    deps.queue.push(
      ok(ready(lines(0), 200)),
      { kind: 'down', cause: 'off' },
      ok(ready(lines(0), 200)),
      ok(ready(lines(100), 200)),
      ok(ready([], 200)),
    );
    const wrapper = await mountScreen(deps);
    await wrapper.get('input[type="search"]').setValue('line');
    await vi.advanceTimersByTimeAsync(300);
    await flushPromises();
    expect(wrapper.text()).toContain('The daemon does not answer');
    expect(wrapper.text()).not.toContain('no lines match');
    await pressed(wrapper, 'Retry');
    wrapper.getComponent(EconomyTable).vm.$emit('nearEnd');
    await flushPromises();
    expect(deps.paths.map((p) => params(p).get('offset'))).toEqual(['0', '0', '0', '100']);
    expect(wrapper.text()).toContain('200 of 200 lines loaded');
    expect(wrapper.text()).not.toContain('list ended early');
    wrapper.unmount();
  });

  it('Retry after a failed next page asks that page again', async () => {
    const deps = fakeDeps();
    deps.queue.push(
      ok(ready(lines(0), 200)),
      { kind: 'down', cause: 'off' },
      ok(ready(lines(100), 200)),
    );
    const wrapper = await mountScreen(deps);
    wrapper.getComponent(EconomyTable).vm.$emit('nearEnd');
    await flushPromises();
    await pressed(wrapper, 'Retry');
    expect(deps.paths.map((p) => params(p).get('offset'))).toEqual(['0', '100', '100']);
    expect(wrapper.text()).toContain('200 of 200 lines loaded');
    wrapper.unmount();
  });

  it("Back to the other game's entry brings its filters, and the game toggle drops the block and the range", async () => {
    openPage('#/market/economy?game=poe2&category=Runes&min=400&q=orb');
    const deps = fakeDeps();
    deps.queue.push(ok(ready([line(0)])));
    const wrapper = await mountScreen(deps);
    await Promise.all([
      wrapper.setProps({ game: 'poe1' }),
      go('#/market/economy?game=poe1&category=Fragment&min=3'),
    ]);
    const back = params(deps.paths.at(-1) ?? '');
    expect([back.get('game'), back.get('category'), back.get('minChaos')]).toEqual([
      'poe1',
      'Fragment',
      '3',
    ]);
    useHubGame().setGame('poe2');
    await wrapper.setProps({ game: 'poe2' });
    await flushPromises();
    const toggled = params(deps.paths.at(-1) ?? '');
    expect([toggled.get('game'), toggled.get('category'), toggled.get('minChaos')]).toEqual([
      null,
      null,
      '0',
    ]);
    wrapper.unmount();
  });

  it('the picked block shows by fill, and no block carries an edge stripe', async () => {
    const deps = fakeDeps();
    deps.queue.push(ok(ready([line(0)])));
    const wrapper = await mountScreen(deps);
    const rail = wrapper.get('nav[aria-label="categories"]');
    expect(rail.get('[aria-pressed="true"]').text()).toContain('All');
    expect(rail.get('[aria-pressed="true"]').classes()).toContain('bg-ew-control');
    expect(rail.html()).not.toContain('border-left');
    wrapper.unmount();
  });
});
