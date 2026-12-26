// @layer unit. S14 AC34, R32: a component takes useHubDeps once in setup and every read reaches the provided fake; with no provider setup throws.
// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, onMounted } from 'vue';
import { z } from 'zod';
import type { HubRead } from './api.ts';
import { HUB_DEPS, useHubDeps, type HubDeps } from './deps.ts';
import { usePoll } from './poll.ts';

const Schema = z.strictObject({ n: z.number() });

// A screen-like component: reads at mount, on a click and on each poll tick, all through the captured deps.
const Reader = defineComponent({
  setup: () => {
    const deps = useHubDeps();
    const load = (): void => {
      deps.read('/hub/data/x/y', Schema).catch((error: unknown) => {
        expect.fail(String(error));
      });
    };
    onMounted(load);
    usePoll(load, 1000);
    return () => h('button', { onClick: load }, 'reload');
  },
});

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('HUB_DEPS', () => {
  it('a component that takes useHubDeps in setup reads through the provided fake at mount, on a click and on a poll tick, and with no provider setup throws no HUB_DEPS provider', async () => {
    const paths: string[] = [];
    const answer: HubRead<never> = { kind: 'down', cause: 'fake' };
    const fake: HubDeps = {
      read: async (path) => {
        paths.push(path);
        return Promise.resolve(answer);
      },
      fetch: async () => Promise.resolve({ kind: 'down', cause: 'fake' }),
      on: () => () => undefined,
      onResync: () => () => undefined,
    };
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const wrapper = mount(Reader, { global: { provide: { [HUB_DEPS]: fake } } });
    expect(paths).toEqual(['/hub/data/x/y']);
    await wrapper.find('button').trigger('click');
    expect(paths).toHaveLength(2);
    vi.advanceTimersByTime(1000);
    expect(paths).toHaveLength(3);
    expect(fetchSpy).not.toHaveBeenCalled();
    wrapper.unmount();

    expect(() => mount(Reader)).toThrow('no HUB_DEPS provider');
    fetchSpy.mockRestore();
  });
});
