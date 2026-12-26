// @layer module. S15c R19, R23, R25, R27, R28, R30 (amended 20.12.2026): what the Economy screen says while its bounds, its rows or its pass are not there, and the address another browser opens.
// @vitest-environment happy-dom
import { RangeSlider } from '@exile-workbench/ui/components/range-slider';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDaemon, ok as body, statusOf } from '../../hub-daemon.testing.ts';
import { HUB_DEPS } from '../../shell/deps.ts';
import {
  empty,
  fakeDeps,
  line,
  mountScreen,
  ok,
  openPage,
  params,
  ready,
  T0,
} from './economy-screen.testing.ts';
import EconomyScreen from './EconomyScreen.vue';
import EconomyTable from './EconomyTable.vue';

const q = (path: string | undefined): string | null => params(path ?? '').get('q');
const priced = (...chaos: number[]) => chaos.map((c, i) => ({ ...line(i), chaos: c }));
const hundred = (from: number) => Array.from({ length: 100 }, (_, i) => line(from + i));
const rangeOf = (wrapper: VueWrapper) => wrapper.getComponent(RangeSlider);

beforeEach(() => {
  openPage();
  window.localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('EconomyScreen bounds', () => {
  it('a blank search asks nothing and spaces round a name never reach the request or the address', async () => {
    const deps = fakeDeps();
    deps.queue.push(ok(ready([line(1)])));
    const wrapper = await mountScreen(deps);
    const search = wrapper.get<HTMLInputElement>('input[type="search"]');
    await search.setValue(' ');
    await vi.advanceTimersByTimeAsync(300);
    expect(deps.paths).toHaveLength(1);
    expect(window.location.hash).not.toContain('q=');
    await search.setValue(' kalandra ');
    await vi.advanceTimersByTimeAsync(300);
    expect(q(deps.paths[1])).toBe('kalandra');
    expect(window.location.hash).toMatch(/q=kalandra(&|$)/u);
    expect(search.element.value).toBe(' kalandra ');
    wrapper.unmount();

    openPage('#/market/economy?q=%20mirror%20');
    const linked = fakeDeps();
    (await mountScreen(linked)).unmount();
    expect(q(linked.paths[0])).toBe('mirror');
  });

  it('the address carries the unit, so a browser with no pick of its own shows what the sender saw', async () => {
    window.localStorage.setItem('hub-economy-poe2-unit', 'ex');
    openPage('#/market/economy?min=5000');
    const deps = fakeDeps();
    deps.queue.push(ok(ready(priced(9000, 6000))));
    (await mountScreen(deps)).unmount();
    expect(window.location.hash).toContain('unit=ex');

    window.localStorage.clear();
    openPage(window.location.hash);
    const other = fakeDeps();
    other.queue.push(ok(ready(priced(9000, 6000))));
    const wrapper = await mountScreen(other);
    expect(rangeOf(wrapper).props('label')).toBe('price, ex');
    expect(rangeOf(wrapper).props('modelValue')).toEqual([10_000, 18_000]);
    expect(window.localStorage.getItem('hub-economy-poe2-unit')).toBeNull();
    wrapper.unmount();
  });

  it('with a cap set the line says how many match it', async () => {
    openPage('#/market/economy?max=500');
    const deps = fakeDeps();
    deps.queue.push(ok(ready(priced(900, 400, 300))));
    const wrapper = await mountScreen(deps);
    expect(wrapper.text()).toContain('2 of 3 lines match');
    expect(wrapper.text()).not.toContain('lines loaded');
    wrapper.unmount();
  });

  it('with a cap set and pages still to read the line says it counts so far', async () => {
    openPage('#/market/economy?max=950');
    const deps = fakeDeps();
    deps.queue.push(ok(ready(hundred(0), 250)));
    const wrapper = await mountScreen(deps);
    expect(wrapper.text()).toContain('50 lines match so far, 100 of 250 read');
    wrapper.unmount();
  });

  it('sorted by name the range ends at the top price of the whole set, and stays open while that is unknown', async () => {
    openPage('#/market/economy?sort=name&dir=asc');
    const deps = fakeDeps();
    deps.queue.push(ok(ready(priced(20, 10), 300)), 'hold');
    const wrapper = await mountScreen(deps);
    expect(deps.paths.map((p) => [params(p).get('sort'), params(p).get('dir')])).toEqual([
      ['name', 'asc'],
      ['chaos', 'desc'],
    ]);
    expect(rangeOf(wrapper).props('open')).toBe(true);
    const upper = wrapper.get<HTMLInputElement>('input[aria-label$="maximum, typed"]');
    expect(upper.element.value).toBe('');
    await upper.setValue('40');
    await upper.trigger('blur');
    await vi.advanceTimersByTimeAsync(250);
    expect(window.location.hash).toContain('max=8000');
    deps.release(ok(ready(priced(1_000_000, 500))));
    await flushPromises();
    expect(rangeOf(wrapper).props('open')).toBe(false);
    expect(rangeOf(wrapper).props('max')).toBe(5000);
    expect(rangeOf(wrapper).props('modelValue')).toEqual([0, 40]);
    wrapper.unmount();
  });

  it('a new question that fails shows no count of the one before', async () => {
    const deps = fakeDeps();
    deps.queue.push(ok(ready([line(0)], 407)), { kind: 'down', cause: 'off' });
    const wrapper = await mountScreen(deps);
    expect(wrapper.text()).toContain('1 of 407 lines loaded');
    wrapper.getComponent(EconomyTable).vm.$emit('sort', 'name');
    await flushPromises();
    expect(wrapper.text()).toContain('The daemon does not answer');
    expect(wrapper.text()).not.toContain('407 lines');
    wrapper.unmount();
  });

  it('no range shows before the first answer, nor when there is none', async () => {
    const deps = fakeDeps();
    deps.queue.push('hold');
    const wrapper = await mountScreen(deps);
    expect(wrapper.findComponent(RangeSlider).exists()).toBe(false);
    expect(wrapper.find('input[type="search"]').exists()).toBe(true);
    deps.release({
      kind: 'refused',
      status: 400,
      error: { code: 'bad_request', message: 'no such block' },
    });
    await flushPromises();
    expect(wrapper.findComponent(RangeSlider).exists()).toBe(false);
    deps.queue.push(ok(ready([line(0)])));
    deps.resync();
    await flushPromises();
    expect(rangeOf(wrapper).props('max')).toBe(5);
    expect(wrapper.findComponent(EconomyTable).exists()).toBe(true);
    wrapper.unmount();
  });

  it('with no pass it names the next step: the Jobs link while the price job is off, its next run while on', async () => {
    const textWith = async (job: 'on' | 'off'): Promise<VueWrapper> => {
      const { deps } = fakeDaemon((path) => {
        const status = statusOf({ poe1League: 'Mercenaries', workers: ['ninja-poe1'] });
        const workers = status.workers.map((w) => ({
          ...w,
          enabled: job === 'on',
          nextTick: T0 + 720_000,
        }));
        return body(path === '/status' ? { ...status, workers } : empty('no-pass'));
      });
      const wrapper = mount(EconomyScreen, {
        props: { game: 'poe1', query: {} },
        global: { provide: { [HUB_DEPS]: deps } },
      });
      await flushPromises();
      return wrapper;
    };
    const off = await textWith('off');
    expect(off.text()).toContain('poe.ninja prices is off, so no prices are read.');
    expect(off.get('a').attributes('href')).toContain('#/run/jobs');
    off.unmount();
    const on = await textWith('on');
    expect(on.text()).toContain('poe.ninja prices is on and runs next in 12 min.');
    expect(on.find('a').exists()).toBe(false);
    on.unmount();
  });
});
