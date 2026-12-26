// @layer unit. S15a R27: over the mounted Jobs screen, the switches of one owner are held from a press until a read begun after its write lands.
// @vitest-environment happy-dom
import type { JobView, WorkerRow } from '@exile-workbench/contracts';
import type { VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  conflict,
  fakeDeps,
  flush,
  mountWith,
  READ_AT,
  rowOf,
  worker,
  type Fake,
} from './jobs-screen.testing.ts';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(READ_AT);
});
afterEach(() => {
  vi.useRealTimers();
});

const boolean = { type: 'boolean' } as const;

/** A daemon that stores what a PUT /settings/sales-watch sends and answers it on GET /settings. */
const salesDaemon = (): { readonly deps: Fake; readonly bodies: () => readonly unknown[] } => {
  const deps = fakeDeps();
  const stored: { value: unknown } = { value: { enabled: true, poe1Enabled: false } };
  const jobsOf = (name: string, over: Partial<WorkerRow>): JobView => ({
    status: worker({ name, ...over }),
    owner: 'sales-watch',
    last: null,
  });
  deps.routes.push((call) => {
    if (call.path === '/jobs') {
      const rows = [
        jobsOf('sales-watch-poe2', {}),
        jobsOf('sales-watch-poe1', { game: 'poe1', enabled: false }),
      ];
      return { status: 200, body: { ok: true, jobs: rows } };
    }
    if (call.path === '/settings') {
      const schema = { properties: { enabled: boolean, poe1Enabled: boolean } };
      const section = { name: 'sales-watch', schema, value: stored.value, restartNeeded: true };
      return { status: 200, body: { ok: true, sections: [section] } };
    }
    if (call.method === 'PUT') {
      stored.value = call.body;
    }
    return undefined;
  });
  return {
    deps,
    bodies: () => deps.calls.filter((c) => c.method === 'PUT').map((c) => c.body),
  };
};

const pressSwitch = async (wrapper: VueWrapper, name: string): Promise<void> => {
  await rowOf(wrapper, name).get('[role="switch"]').trigger('click');
  await flush();
};

describe('two switches of one owner', () => {
  it('while one is written and until the read after it lands, the other sends nothing, and then it keeps what the first wrote', async () => {
    const { deps, bodies } = salesDaemon();
    const wrapper = await mountWith(deps);
    const put = Promise.withResolvers<undefined>();
    const reread = Promise.withResolvers<undefined>();
    deps.waits.push(async (call) => {
      if (call.method === 'PUT') {
        await put.promise;
      } else if (call.path === '/settings') {
        await reread.promise;
      }
    });

    await pressSwitch(wrapper, 'sales-watch-poe1');
    await pressSwitch(wrapper, 'sales-watch-poe2');
    expect(bodies()).toEqual([{ enabled: true, poe1Enabled: true }]);
    put.resolve(undefined);
    await flush();
    await pressSwitch(wrapper, 'sales-watch-poe2');
    expect(bodies()).toHaveLength(1);
    reread.resolve(undefined);
    await flush();
    await pressSwitch(wrapper, 'sales-watch-poe2');
    expect(bodies()).toEqual([
      { enabled: true, poe1Enabled: true },
      { enabled: false, poe1Enabled: true },
    ]);
  });

  it('a read asked for while an older one hangs runs after it, and a failed read after a write keeps the lock until the next poll reads', async () => {
    const { deps, bodies } = salesDaemon();
    const wrapper = await mountWith(deps);
    const older = Promise.withResolvers<undefined>();
    const hung = { left: 1 };
    deps.waits.push(async (call) => {
      if (call.path === '/settings' && hung.left > 0) {
        hung.left -= 1;
        await older.promise;
      }
    });
    const reads = (): number => deps.calls.filter((c) => c.path === '/settings').length;
    deps.resync();
    await pressSwitch(wrapper, 'sales-watch-poe1');
    expect(reads()).toBe(2);
    older.resolve(undefined);
    await flush();
    expect(reads()).toBe(3);
    const on = (name: string) =>
      rowOf(wrapper, name).get('[role="switch"]').attributes('aria-checked');
    expect(on('sales-watch-poe1')).toBe('true');

    const refusals = [conflict('read')];
    deps.routes.unshift((call) => (call.path === '/settings' ? refusals.shift() : undefined));
    await pressSwitch(wrapper, 'sales-watch-poe2');
    await pressSwitch(wrapper, 'sales-watch-poe1');
    expect(bodies()).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(5000);
    await pressSwitch(wrapper, 'sales-watch-poe1');
    expect(bodies().at(-1)).toEqual({ enabled: false, poe1Enabled: false });
  });

  it('a refused write frees its section at once', async () => {
    const { deps, bodies } = salesDaemon();
    const wrapper = await mountWith(deps);
    const refusals = [conflict('write')];
    deps.routes.unshift((call) => (call.method === 'PUT' ? refusals.shift() : undefined));
    await pressSwitch(wrapper, 'sales-watch-poe1');
    expect(rowOf(wrapper, 'sales-watch-poe1').get('[role="alert"]').text()).toBe('the job refused');
    await pressSwitch(wrapper, 'sales-watch-poe2');
    expect(bodies()).toHaveLength(2);
  });
});
