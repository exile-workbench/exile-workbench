// @layer module. S15c Task 8 (R19 to R28, R30, R32; AC27, AC29, AC30, AC31, AC34, AC36, AC37, AC42): the Economy screen over a fake HUB_DEPS.
// @vitest-environment happy-dom
import { ToggleGroup } from '@exile-workbench/ui/components/toggle-group';
import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fmtDateTime } from '../../shell/time.ts';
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
import EconomyTable from './EconomyTable.vue';

beforeEach(() => {
  openPage();
  window.localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('EconomyScreen', () => {
  it('near-end sends no request while a page is in flight or the walk is done and one at the held offset otherwise', async () => {
    const deps = fakeDeps();
    deps.queue.push(
      ok(
        ready(
          Array.from({ length: 100 }, (_, i) => line(i)),
          250,
        ),
      ),
      'hold',
    );
    const wrapper = await mountScreen(deps);
    const table = wrapper.getComponent(EconomyTable);
    table.vm.$emit('nearEnd');
    await flushPromises();
    expect(deps.paths).toHaveLength(2);
    expect(params(deps.paths[1] ?? '').get('offset')).toBe('100');
    table.vm.$emit('nearEnd');
    await flushPromises();
    expect(deps.paths).toHaveLength(2);
    deps.release(
      ok(
        ready(
          Array.from({ length: 100 }, (_, i) => line(100 + i)),
          250,
        ),
      ),
    );
    deps.queue.push(ok(ready([], 250)));
    await flushPromises();
    table.vm.$emit('nearEnd');
    await flushPromises();
    expect(deps.paths).toHaveLength(3);
    expect(params(deps.paths[2] ?? '').get('offset')).toBe('200');
    table.vm.$emit('nearEnd');
    await flushPromises();
    expect(deps.paths).toHaveLength(3);
    wrapper.unmount();
  });

  it('B-W2: a resync settling while a page read is in flight leaves near-end silent, and the page answer arms the next offset', async () => {
    const deps = fakeDeps();
    const page1 = ok(
      ready(
        Array.from({ length: 100 }, (_, i) => line(i)),
        250,
      ),
    );
    deps.queue.push(page1, 'hold', page1);
    const wrapper = await mountScreen(deps);
    const table = wrapper.getComponent(EconomyTable);
    table.vm.$emit('nearEnd');
    await flushPromises();
    deps.resync();
    await flushPromises();
    expect(deps.paths.map((p) => params(p).get('offset'))).toEqual(['0', '100', '0']);
    table.vm.$emit('nearEnd');
    await flushPromises();
    expect(deps.paths).toHaveLength(3);

    deps.release(
      ok(
        ready(
          Array.from({ length: 100 }, (_, i) => line(100 + i)),
          250,
        ),
      ),
    );
    await flushPromises();
    expect(wrapper.text()).toContain('200 of 250 lines loaded');
    table.vm.$emit('nearEnd');
    await flushPromises();
    expect(deps.paths).toHaveLength(4);
    expect(params(deps.paths[3] ?? '').get('offset')).toBe('200');
    wrapper.unmount();
  });

  it('the mount sends one request before the first poll tick, and a 300000 ms tick and a bus resync each re-ask page 1 once', async () => {
    const deps = fakeDeps();
    deps.queue.push(ok(ready([line(1)])));
    const wrapper = await mountScreen(deps);
    expect(deps.paths).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(299_999);
    expect(deps.paths).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(deps.paths).toHaveLength(2);
    expect(params(deps.paths[1] ?? '').get('offset')).toBe('0');
    deps.resync();
    await flushPromises();
    expect(deps.paths).toHaveLength(3);
    expect(params(deps.paths[2] ?? '').get('offset')).toBe('0');
    wrapper.unmount();
  });

  it('Price twice then Name once ask chaos asc, chaos desc, name asc after the first chaos desc', async () => {
    const deps = fakeDeps();
    const wrapper = await mountScreen(deps);
    const table = wrapper.getComponent(EconomyTable);
    for (const key of ['chaos', 'chaos', 'name']) {
      table.vm.$emit('sort', key);
      await flushPromises();
    }
    expect(deps.paths.map((p) => [params(p).get('sort'), params(p).get('dir')])).toEqual([
      ['chaos', 'desc'],
      ['chaos', 'asc'],
      ['chaos', 'desc'],
      ['name', 'asc'],
    ]);
    wrapper.unmount();
  });

  it('a stored ex opens in ex and a throwing storage opens in div', async () => {
    window.localStorage.setItem('hub-economy-poe2-unit', 'ex');
    const stored = await mountScreen(fakeDeps());
    expect(stored.getComponent(ToggleGroup).props('modelValue')).toBe('ex');
    stored.unmount();
    openPage();
    vi.spyOn(window.localStorage, 'getItem').mockImplementationOnce(() => {
      throw new Error('storage refused');
    });
    const refused = await mountScreen(fakeDeps());
    expect(refused.getComponent(ToggleGroup).props('modelValue')).toBe('div');
    refused.unmount();
  });

  it('a ready answer shows the age Badge with a DD.MM.YYYY HH:mm Tooltip, no-pass says it once with no controls and endedEarly its Badge', async () => {
    const deps = fakeDeps();
    const page = Array.from({ length: 100 }, (_, i) => line(i));
    deps.queue.push(ok(ready(page, 300)), ok(ready(page, 300)));
    const wrapper = await mountScreen(deps);
    const age = wrapper.get('.pass-age');
    expect(age.text()).toBe('1 min ago');
    expect(wrapper.text()).toContain('prices 1 min ago');
    expect(age.attributes('aria-label')).toBe(
      `the poe.ninja pass was downloaded ${fmtDateTime(T0 - 60_000)}`,
    );
    expect(wrapper.text()).toContain('100 of 300 lines loaded');
    expect(wrapper.text()).toContain('1 div = 200 c or 400 ex');
    wrapper.getComponent(EconomyTable).vm.$emit('nearEnd');
    await flushPromises();
    expect(wrapper.text()).toContain('list ended early');
    wrapper.unmount();

    const none = fakeDeps();
    none.queue.push(ok(empty('no-pass')));
    const never = await mountScreen(none);
    expect(never.text()).toContain('no poe.ninja pass is stored for');
    expect(never.text()).not.toContain('prices');
    expect(never.findAll('input')).toHaveLength(0);
    never.unmount();
  });

  it('a pass downloaded at zero shows a dash and no 1970 date', async () => {
    const deps = fakeDeps();
    const page = Array.from({ length: 10 }, (_, i) => line(i));
    deps.queue.push(ok({ ...ready(page), pass: { id: 7, ts: T0, downloadedMs: 0 } }));
    const wrapper = await mountScreen(deps);
    expect(wrapper.text()).not.toContain('1970');
    expect(wrapper.find('.pass-age').exists()).toBe(false);
    expect(wrapper.text()).toContain('prices —');
    wrapper.unmount();
  });

  it('no-league, no-pass and unreadable paint their texts and a refused 500 is an error Banner in the panel, no toast, cleared by the next good answer', async () => {
    const texts: string[] = [];
    for (const state of ['no-league', 'no-pass', 'unreadable'] as const) {
      const deps = fakeDeps();
      deps.queue.push(ok(empty(state)));
      const wrapper = await mountScreen(deps);
      texts.push(wrapper.text());
      wrapper.unmount();
    }
    expect(texts[0]).toContain(
      'no PoE2 league is set, pick it here: tray icon, Configure Exile Workbench...',
    );
    expect(texts[1]).toContain('no poe.ninja pass is stored for Rise of the Abyssal yet');
    expect(texts[2]).toContain('the newest PoE2 pass does not read');

    const deps = fakeDeps();
    deps.queue.push(
      {
        kind: 'refused',
        status: 500,
        error: { code: 'internal_error', message: 'the daemon failed to answer' },
      },
      ok(ready([line(1)])),
    );
    const wrapper = await mountScreen(deps);
    expect(wrapper.get('[role="alert"]').text()).not.toBe('');
    deps.resync();
    await flushPromises();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Line 1');
    wrapper.unmount();
  });

  it('every request path is /hub/data/economy/lines with no game or league key', async () => {
    const deps = fakeDeps();
    deps.queue.push(
      ok(
        ready(
          Array.from({ length: 100 }, (_, i) => line(i)),
          250,
        ),
      ),
    );
    const wrapper = await mountScreen(deps);
    wrapper.getComponent(EconomyTable).vm.$emit('nearEnd');
    wrapper.getComponent(EconomyTable).vm.$emit('sort', 'name');
    await flushPromises();
    deps.resync();
    await flushPromises();
    expect(deps.paths.length).toBeGreaterThanOrEqual(3);
    for (const path of deps.paths) {
      expect(path.startsWith('/hub/data/economy/lines?')).toBe(true);
      expect(params(path).has('game')).toBe(false);
      expect(params(path).has('league')).toBe(false);
    }
    wrapper.unmount();
  });
});
