// @layer unit. S15a AC18, AC27, R3, R18: the Logs screen debounces contains, polls only while follow is on, drills on a reqId token, and asks only its two routes.
// @vitest-environment happy-dom
import type { LogDaysAnswer, LogsAnswer } from '@exile-workbench/contracts';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import type { HubRead } from '../../shell/api.ts';
import { HUB_DEPS, type HubDeps } from '../../shell/deps.ts';
import LogsScreen from './LogsScreen.vue';

const days = (): LogDaysAnswer => ({ ok: true, days: ['2026-10-31', '2026-10-30'] });

const lines = (): LogsAnswer => ({
  ok: true,
  day: '2026-10-31',
  lines: [
    {
      offset: 0,
      time: 1789990060000,
      level: 'warn',
      module: 'jobs',
      msg: 'slow run',
      rest: 'reqId=r-7 job=x',
    },
  ],
  scannedBytes: 120,
  truncated: false,
  unreadable: 0,
});

type Fake = HubDeps & { readonly paths: string[] };

const fakeDeps = (): Fake => {
  const paths: string[] = [];
  return {
    read: async <T>(path: string, schema: z.ZodType<T>): Promise<HubRead<T>> => {
      paths.push(path);
      const body = path.startsWith('/hub/data/logs/days') ? days() : lines();
      const parsed = schema.safeParse(body);
      return Promise.resolve(
        parsed.success
          ? { kind: 'ok', status: 200, value: parsed.data }
          : { kind: 'unparsed', detail: parsed.error.message },
      );
    },
    fetch: async () => Promise.resolve({ kind: 'down', cause: 'not used' }),
    on: () => () => undefined,
    onResync: () => () => undefined,
    paths,
  };
};

// Settles pending promises on the fake clock.
const flushPromises = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
};

const lineReads = (deps: Fake): string[] =>
  deps.paths.filter((p) => p.startsWith('/hub/data/logs/lines'));

const mountWith = (deps: Fake): ReturnType<typeof mount> =>
  mount(LogsScreen, {
    props: { game: 'poe2', query: {} },
    global: { provide: { [HUB_DEPS]: deps } },
    attachTo: document.body,
  });

beforeEach(() => {
  vi.useFakeTimers();
  window.location.hash = '#/run/logs';
  window.dispatchEvent(new HashChangeEvent('hashchange'));
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('Logs screen', () => {
  it('the contains field follows the address over Back', async () => {
    window.location.hash = '#/run/logs?contains=r-7';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    const wrapper = mountWith(fakeDeps());
    await flushPromises();
    const field = () => wrapper.get<HTMLInputElement>('input[type="search"]').element.value;
    expect(field()).toBe('r-7');
    window.location.hash = '#/run/logs';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await flushPromises();
    expect(field()).toBe('');
    wrapper.unmount();
  });

  it('a blank contains asks nothing and spaces round it never reach the request', async () => {
    const deps = fakeDeps();
    const wrapper = mountWith(deps);
    await flushPromises();
    await wrapper.get('input[type="search"]').setValue('  ');
    await vi.advanceTimersByTimeAsync(300);
    expect(lineReads(deps)).toHaveLength(1);
    await wrapper.get('input[type="search"]').setValue(' slow run ');
    await vi.advanceTimersByTimeAsync(300);
    expect(lineReads(deps).at(-1)).toContain('&contains=slow+run&');
    expect(window.location.hash).toMatch(/contains=slow\+run$/u);
    wrapper.unmount();
  });

  it('the contains field takes no more than the route does', async () => {
    const wrapper = mountWith(fakeDeps());
    await flushPromises();
    expect(wrapper.get('input[type="search"]').attributes('maxlength')).toBe('200');
    wrapper.unmount();
  });

  it('follow goes to the newest line when switched on and keeps the place of a reader who scrolled up', async () => {
    const wrapper = mountWith(fakeDeps());
    await flushPromises();
    const box = wrapper.get('.overflow-auto').element;
    Object.defineProperty(box, 'scrollHeight', { value: 1000 });
    Object.defineProperty(box, 'clientHeight', { value: 200 });
    await wrapper.get('[role="switch"]').trigger('click');
    await flushPromises();
    expect(box.scrollTop).toBe(1000);
    box.scrollTop = 800;
    await vi.advanceTimersByTimeAsync(5000);
    expect(box.scrollTop).toBe(1000);
    box.scrollTop = 300;
    await vi.advanceTimersByTimeAsync(5000);
    expect(box.scrollTop).toBe(300);
    wrapper.unmount();
  });

  it('three keystrokes within 300 ms read once, follow reads every 5000 ms only while on, and a pressed reqId token reads with contains r-7', async () => {
    const deps = fakeDeps();
    const wrapper = mountWith(deps);
    await flushPromises();
    expect(lineReads(deps)).toEqual(['/hub/data/logs/lines?day=2026-10-31&level=info&n=500']);

    const field = wrapper.get('input[type="search"]');
    await field.setValue('a');
    await vi.advanceTimersByTimeAsync(100);
    await field.setValue('ab');
    await vi.advanceTimersByTimeAsync(100);
    await field.setValue('abc');
    await vi.advanceTimersByTimeAsync(299);
    expect(lineReads(deps)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(lineReads(deps)).toEqual([
      '/hub/data/logs/lines?day=2026-10-31&level=info&n=500',
      '/hub/data/logs/lines?day=2026-10-31&level=info&contains=abc&n=500',
    ]);

    await vi.advanceTimersByTimeAsync(15000);
    expect(lineReads(deps)).toHaveLength(2);
    await wrapper.get('[role="switch"]').trigger('click');
    await flushPromises();
    await vi.advanceTimersByTimeAsync(5000);
    expect(lineReads(deps)).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(5000);
    expect(lineReads(deps)).toHaveLength(4);
    await wrapper.get('[role="switch"]').trigger('click');
    await flushPromises();
    await vi.advanceTimersByTimeAsync(15000);
    expect(lineReads(deps)).toHaveLength(4);

    const token = wrapper.findAll('button').find((b) => b.text() === 'reqId=r-7');
    expect(token).toBeDefined();
    await token?.trigger('click');
    await flushPromises();
    expect(lineReads(deps).at(-1)).toBe(
      '/hub/data/logs/lines?day=2026-10-31&level=info&contains=r-7&n=500',
    );
    expect(wrapper.get<HTMLInputElement>('input[type="search"]').element.value).toBe('r-7');
    await vi.advanceTimersByTimeAsync(1000);
    expect(lineReads(deps)).toHaveLength(5);
    wrapper.unmount();
  });

  it('a request id is in a row once, and the row is one Tab stop', async () => {
    const wrapper = mountWith(fakeDeps());
    await flushPromises();
    const row = wrapper.get('tbody tr');
    expect(row.text().match(/r-7/gu)).toHaveLength(1);
    expect(
      row.findAll<HTMLElement>('button, [tabindex]').filter((c) => c.element.tabIndex === 0),
    ).toHaveLength(1);
    wrapper.unmount();
  });

  it('the level, the words and a past day stay in the address and come back with it', async () => {
    const wrapper = mountWith(fakeDeps());
    await flushPromises();
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'error')
      ?.trigger('click');
    await wrapper.get('input[type="search"]').setValue('slow');
    await vi.advanceTimersByTimeAsync(300);
    wrapper.unmount();
    expect(window.location.hash).toContain('level=error');
    expect(window.location.hash).toContain('contains=slow');

    window.location.hash = `${window.location.hash}&day=2026-10-30`;
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    const deps = fakeDeps();
    const again = mountWith(deps);
    await flushPromises();
    expect(lineReads(deps)).toEqual([
      '/hub/data/logs/lines?day=2026-10-30&level=error&contains=slow&n=500',
    ]);
    expect(again.get<HTMLInputElement>('input[type="search"]').element.value).toBe('slow');
    again.unmount();
  });

  it('asks only /hub/data/logs/lines and /hub/data/logs/days', async () => {
    const deps = fakeDeps();
    const wrapper = mountWith(deps);
    await flushPromises();
    await wrapper.get('input[type="search"]').setValue('slow');
    await vi.advanceTimersByTimeAsync(300);
    await wrapper.get('[role="switch"]').trigger('click');
    await vi.advanceTimersByTimeAsync(10000);
    expect(deps.paths.length).toBeGreaterThan(3);
    expect(new Set(deps.paths.map((p) => p.split('?')[0]))).toEqual(
      new Set(['/hub/data/logs/days', '/hub/data/logs/lines']),
    );
    wrapper.unmount();
  });
});
