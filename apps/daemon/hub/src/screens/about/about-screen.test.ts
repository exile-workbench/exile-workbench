// @layer unit. S15a AC27, R3, R25: the About screen asks only /status, once at mount and once per resync, over a fake HUB_DEPS.
// @vitest-environment happy-dom
import type { Status } from '@exile-workbench/contracts';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import type { HubRead } from '../../shell/api.ts';
import { HUB_DEPS, type HubDeps } from '../../shell/deps.ts';
import AboutScreen from './AboutScreen.vue';

const status = (): Status => ({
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
  budget: null,
  paused: null,
  game: { running: null, reportedAtMs: null },
  contracts: { violations: {} },
});

// Settles pending promises on the fake clock.
const flushPromises = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
};

type Fake = HubDeps & { readonly paths: string[]; readonly resync: () => void };

const fakeDeps = (): Fake => {
  const paths: string[] = [];
  const resyncs: (() => void)[] = [];
  return {
    read: async <T>(path: string, schema: z.ZodType<T>): Promise<HubRead<T>> => {
      paths.push(path);
      const parsed = schema.safeParse(status());
      return Promise.resolve(
        parsed.success
          ? { kind: 'ok', status: 200, value: parsed.data }
          : { kind: 'unparsed', detail: parsed.error.message },
      );
    },
    fetch: async () => Promise.resolve({ kind: 'down', cause: 'not used' }),
    on: () => () => undefined,
    onResync: (read) => {
      resyncs.push(read);
      return () => undefined;
    },
    paths,
    resync: () => {
      for (const read of resyncs) {
        read();
      }
    },
  };
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('About screen', () => {
  it('asks only /status, at mount and on resync', async () => {
    const deps = fakeDeps();
    const wrapper = mount(AboutScreen, {
      props: { game: 'poe2', query: {} },
      global: { provide: { [HUB_DEPS]: deps } },
    });
    await flushPromises();
    expect(deps.paths).toEqual(['/status']);
    expect(wrapper.text()).toContain('1638d16');
    await vi.advanceTimersByTimeAsync(20000);
    expect(deps.paths).toEqual(['/status']);
    deps.resync();
    await flushPromises();
    expect(deps.paths).toEqual(['/status', '/status']);
  });

  it('the About screen shows a Browser extension row with a Pair button', async () => {
    const wrapper = mount(AboutScreen, {
      props: { game: 'poe2', query: {} },
      global: { provide: { [HUB_DEPS]: fakeDeps() } },
    });
    await flushPromises();
    const header = wrapper.findAll('th').find((th) => th.text() === 'Browser extension');
    expect(header?.attributes('scope')).toBe('row');
    const button = header?.element.parentElement?.querySelector('button');
    expect(button?.textContent.trim()).toBe('Pair the browser extension');
    expect(button?.querySelector('.sr-only')?.textContent).toBe(' the browser extension');
    expect(button?.getAttribute('type')).toBe('button');
  });
});
