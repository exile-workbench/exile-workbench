// @layer unit. S15a AC2, AC3, AC27, R2, R3, R6, R9, R10: the Status screen keeps its last answer under a failed read, reads at mount, per 5000 ms and on resync, one read at a time, asks only /status, and paints the game it is given.
// @vitest-environment happy-dom
import type { HubGame, Status, StoreHealth } from '@exile-workbench/contracts';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import type { HubRead } from '../../shell/api.ts';
import { HUB_DEPS, type HubDeps } from '../../shell/deps.ts';
import { fmtClock, fmtDuration } from '../../shell/time.ts';
import StatusScreen from './StatusScreen.vue';

const status = (revision: string): Status => ({
  ok: true,
  version: '0.1.0',
  revision,
  protocol: 1,
  uptimeMs: 360000,
  ready: true,
  config: { port: 17860, poe2League: 'Standard', accountName: '' },
  session: true,
  store: null,
  modules: [{ name: 'status', state: 'ready', error: null }],
  workers: [],
  ninja: null,
  liquidity: null,
  budget: null,
  paused: null,
  game: { running: null, reportedAtMs: null },
  contracts: { violations: {} },
});

const FIRST_AT = 1789990060000;

const storeAt = (path: string): StoreHealth => ({
  path,
  bytes: 1048576,
  reachable: true,
  error: null,
  checkedAtMs: FIRST_AT,
  writable: true,
  lastWriteError: null,
  quickCheck: 'ok',
  cleanStart: true,
  queued: 0,
  rejected: 0,
  refusedOps: 0,
  tornTails: 0,
  unreadableLines: 0,
  longReads: 0,
  meta: { stored: 0, failed: 0, lastError: null },
});

type Answer = { readonly kind: 'ok'; readonly value: Status } | { readonly kind: 'down' };

type Fake = HubDeps & {
  readonly paths: string[];
  readonly resync: () => void;
  readonly answers: (() => Promise<Answer>)[];
};

// Each read takes the next queued answer, the last one repeating.
const fakeDeps = (): Fake => {
  const paths: string[] = [];
  const resyncs: (() => void)[] = [];
  const answers: (() => Promise<Answer>)[] = [];
  return {
    read: async <T>(path: string, schema: z.ZodType<T>): Promise<HubRead<T>> => {
      paths.push(path);
      const next = answers.length > 1 ? answers.shift() : answers[0];
      const answer = next === undefined ? { kind: 'down' as const } : await next();
      if (answer.kind === 'down') {
        return { kind: 'down', cause: 'refused' };
      }
      const parsed = schema.safeParse(answer.value);
      return parsed.success
        ? { kind: 'ok', status: 200, value: parsed.data }
        : { kind: 'unparsed', detail: parsed.error.message };
    },
    fetch: async () => Promise.resolve({ kind: 'down', cause: 'not used' }),
    on: () => () => undefined,
    onResync: (read) => {
      resyncs.push(read);
      return () => undefined;
    },
    paths,
    answers,
    resync: () => {
      for (const read of resyncs) {
        read();
      }
    },
  };
};

const ok =
  (revision: string): (() => Promise<Answer>) =>
  async () =>
    Promise.resolve({ kind: 'ok', value: status(revision) });
const down = async (): Promise<Answer> => Promise.resolve({ kind: 'down' });

// Settles pending promises on the fake clock.
const flushPromises = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
};

const mountWith = (deps: Fake, game: HubGame = 'poe2'): ReturnType<typeof mount> =>
  mount(StatusScreen, {
    props: { game, query: {} },
    global: { provide: { [HUB_DEPS]: deps } },
  });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(FIRST_AT);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('Status screen', () => {
  it("shows the league, the store's path and the poe.ninja pass age of the game it is given, never the other game's", async () => {
    const both: Status = {
      ...status('r'),
      config: { port: 17860, poe1League: 'Covens', poe2League: 'Standard', accountName: '' },
      store: storeAt('data/state-poe2.db'),
      storePoe1: storeAt('data/state-poe1.db'),
      ninja: { passAgeMs: 60000, uniquesAgeMs: null, poe1PassAgeMs: 300000 },
    };
    const facts = async (game: HubGame): Promise<readonly boolean[]> => {
      const deps = fakeDeps();
      deps.answers.push(async () => Promise.resolve({ kind: 'ok', value: both }));
      const wrapper = mountWith(deps, game);
      await flushPromises();
      const text = wrapper.html();
      wrapper.unmount();
      return [
        ['Covens', 'state-poe1.db', fmtDuration(300000)],
        ['Standard', 'state-poe2.db', fmtDuration(60000)],
      ].flatMap((own) => own.map((fact) => text.includes(fact)));
    };
    expect(await facts('poe1')).toEqual([true, true, true, false, false, false]);
    expect(await facts('poe2')).toEqual([false, false, false, true, true, true]);
  });

  it('a failed read after a good one keeps the rows with the banner and the as-of Badge, and the next good read clears both', async () => {
    const deps = fakeDeps();
    deps.answers.push(ok('first-rev'), down, ok('third-rev'));
    const wrapper = mountWith(deps);
    await flushPromises();
    expect(wrapper.text()).toContain('first-rev');
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);

    await vi.advanceTimersByTimeAsync(5000);
    expect(wrapper.text()).toContain('first-rev');
    expect(wrapper.findAll('[role="alert"]')).toHaveLength(1);
    expect(wrapper.get('[role="alert"]').text()).toContain('The daemon does not answer');
    expect(wrapper.text()).toContain(`as of ${fmtClock(FIRST_AT)}`);

    await vi.advanceTimersByTimeAsync(5000);
    expect(wrapper.text()).toContain('third-rev');
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('as of');
    wrapper.unmount();
  });

  it('reads at mount, every 5000 ms, on resync and never twice while a read hangs', async () => {
    const deps = fakeDeps();
    deps.answers.push(ok('a'));
    const wrapper = mountWith(deps);
    await flushPromises();
    expect(deps.paths).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(4999);
    expect(deps.paths).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(deps.paths).toHaveLength(2);
    deps.resync();
    await flushPromises();
    expect(deps.paths).toHaveLength(3);

    const hang = Promise.withResolvers<undefined>();
    deps.answers.splice(0, deps.answers.length, async () => {
      await hang.promise;
      return { kind: 'ok', value: status('late') };
    });
    await vi.advanceTimersByTimeAsync(5000);
    expect(deps.paths).toHaveLength(4);
    deps.resync();
    await vi.advanceTimersByTimeAsync(15000);
    expect(deps.paths).toHaveLength(4);
    hang.resolve(undefined);
    await flushPromises();
    expect(wrapper.text()).toContain('late');
    wrapper.unmount();
  });

  it('the size and the revision copy their whole text, and no path and no protocol is in the text', async () => {
    const deps = fakeDeps();
    const revision = '5dc13e3106b75a1c33b5f15e8d14dbdaa70f9e60';
    const path = 'C:\\data\\state-poe2.db';
    deps.answers.push(async () =>
      Promise.resolve({ kind: 'ok', value: { ...status(revision), store: storeAt(path) } }),
    );
    const write = vi.spyOn(window.navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    const wrapper = mountWith(deps);
    await flushPromises();
    expect(wrapper.text()).not.toContain(path);
    expect(wrapper.text()).not.toContain(revision);
    expect(wrapper.text()).not.toContain('Protocol');
    for (const button of wrapper.findAll('button')) {
      await button.trigger('click');
    }
    expect(write.mock.calls).toEqual([[revision], [path]]);
    write.mockRestore();
    wrapper.unmount();
  });

  it('asks only /status', async () => {
    const deps = fakeDeps();
    deps.answers.push(ok('a'), down, ok('b'));
    const wrapper = mountWith(deps);
    await flushPromises();
    await vi.advanceTimersByTimeAsync(15000);
    deps.resync();
    await flushPromises();
    expect(deps.paths.length).toBeGreaterThan(3);
    expect(new Set(deps.paths)).toEqual(new Set(['/status']));
    wrapper.unmount();
  });
});
