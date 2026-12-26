// @layer unit. S15a AC27, R3, R19: the Budget screen asks only /status and, for the other identities (S31 R10, D25), /bank/identities, at mount, per 5000 ms and on resync, and paints the bank's panels.
// @vitest-environment happy-dom
import type { Status } from '@exile-workbench/contracts';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import type { HubRead } from '../../shell/api.ts';
import { HUB_DEPS, type HubDeps } from '../../shell/deps.ts';
import BudgetScreen from './BudgetScreen.vue';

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
  budget: {
    identity: 'workbench',
    families: {
      search: {
        windows: [{ max: 5, periodSec: 10, used: 1, rule: 'Ip', backgroundMax: 2 }],
        queued: 0,
        gatedMs: 0,
        spend: { overlay: 1 },
        tooManyRequests: 0,
        foreignSpend: 0,
        nextSlotMs: 0,
      },
    },
    backgroundSearches: { max: 8, periodSec: 3600, used: 2, reserved: 0, resetMs: 0 },
    incidents: [],
    persisted: { lastStoredMs: null, consecutiveFailures: 0 },
    guard: { verdict: 'allow', atMs: null },
  },
  paused: null,
  game: { running: null, reportedAtMs: null },
  contracts: { violations: {} },
});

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

// Settles pending promises on the fake clock.
const flushPromises = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('Budget screen', () => {
  it('asks only /status and /bank/identities', async () => {
    const deps = fakeDeps();
    const wrapper = mount(BudgetScreen, {
      props: { game: 'poe2', query: {} },
      global: { provide: { [HUB_DEPS]: deps } },
    });
    await flushPromises();
    expect(deps.paths).toEqual(['/status', '/bank/identities']);
    expect(wrapper.text()).toContain('2 / 8 per 1 h');
    expect(wrapper.findAll('[role="meter"]').length).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(5000);
    expect(deps.paths).toHaveLength(4);
    deps.resync();
    await flushPromises();
    expect(deps.paths.filter((p) => p === '/status')).toHaveLength(3);
    expect(deps.paths.filter((p) => p === '/bank/identities')).toHaveLength(3);
    wrapper.unmount();
  });

  it('no trace id and no 429s are in the text: the id is on its copy button', async () => {
    const deps = fakeDeps();
    const base = status();
    const incident = {
      tsMs: 1,
      kind: '429',
      family: 'search',
      origin: 'own',
      gateSec: 60,
      strikes: 1,
      traceId: 'bank-944',
    } as const;
    const wrapper = mount(BudgetScreen, {
      props: { game: 'poe2', query: {} },
      global: {
        provide: {
          [HUB_DEPS]: {
            ...deps,
            read: async <T>(_path: string, schema: z.ZodType<T>): Promise<HubRead<T>> => {
              const parsed = schema.safeParse({
                ...base,
                budget: { ...base.budget, incidents: [incident] },
              });
              return Promise.resolve(
                parsed.success
                  ? { kind: 'ok', status: 200, value: parsed.data }
                  : { kind: 'down', cause: 'the other route' },
              );
            },
          },
        },
      },
    });
    await flushPromises();
    expect(wrapper.text()).toContain('refused by the site');
    expect(wrapper.text()).not.toMatch(/429|bank-944/u);
    expect(wrapper.find('button[title="copy the trace id bank-944"]').exists()).toBe(true);
    wrapper.unmount();
  });

  // The live Hub painted "QueuedGated", "Foreign spendSpend" and "LeftLoad": cells with no gutter.
  it('every Families and Windows cell carries a gutter, and each column aligns its head with its cells', async () => {
    const wrapper = mount(BudgetScreen, {
      props: { game: 'poe2', query: {} },
      global: { provide: { [HUB_DEPS]: fakeDeps() } },
    });
    await flushPromises();
    const tables = wrapper.findAll('table').filter((t) => {
      const heads = t.findAll('thead th').map((th) => th.text());
      return heads.includes('Queued') || heads.includes('Left');
    });
    expect(tables).toHaveLength(2);
    for (const table of tables) {
      const heads = table.findAll('thead th');
      const right = heads.map((th) => th.classes().includes('text-right'));
      for (const row of table.findAll('tbody tr')) {
        const cells = row.findAll('td');
        expect(cells).toHaveLength(heads.length);
        expect(cells.map((td) => td.classes().includes('text-right'))).toEqual(right);
      }
      // Each cell after a row's first keeps a left gutter from its neighbour.
      const unpadded = table
        .findAll('tr')
        .flatMap((row) => row.findAll('th, td').slice(1))
        .filter((cell) => !cell.classes().some((c) => /^p[lx]-\d/u.test(c)));
      expect(unpadded.map((cell) => cell.text())).toEqual([]);
    }
    wrapper.unmount();
  });
});
