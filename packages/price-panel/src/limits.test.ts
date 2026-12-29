// @layer unit. (moved with the limits view): the limits view shows the daemon bank's search and fetch windows and next slot, read through main's /ew/status.
// @vitest-environment happy-dom
import type { BankFamilyStatus, BankIdentitiesAnswer, Status } from '@exile-workbench/contracts';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, ref } from 'vue';
import type { DoorFetch } from './adapter.ts';
import {
  bankLimitsOf,
  limitLinesOf,
  readBankLimits,
  useBankLimits,
  type BankLimitsView,
} from './limits.ts';

const family = (over: Partial<BankFamilyStatus>): BankFamilyStatus => ({
  windows: [
    { max: 3, periodSec: 5, used: 1, rule: 'Account', backgroundMax: 1 },
    { max: 15, periodSec: 60, used: 15, rule: 'Ip', backgroundMax: 12 },
  ],
  queued: 0,
  gatedMs: 0,
  spend: {},
  tooManyRequests: 0,
  foreignSpend: 0,
  nextSlotMs: 0,
  ...over,
});

const status = (budget: Status['budget']): Status => ({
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
  budget,
  paused: null,
  game: { running: null, reportedAtMs: null },
  contracts: { violations: {} },
});

type Budget = NonNullable<Status['budget']>;
const bank = (families: Budget['families']): Budget => ({
  identity: 'workbench',
  families,
  backgroundSearches: { max: 8, periodSec: 3600, used: 0, reserved: 0, resetMs: 0 },
  incidents: [],
  persisted: { lastStoredMs: null, consecutiveFailures: 0 },
  guard: { verdict: 'allow', atMs: null },
});

describe('bankLimitsOf', () => {
  it('search then fetch, each window as used / max over its seconds with its rule, the next slot free or in whole seconds, and other families left out', () => {
    const view = bankLimitsOf(
      status(
        bank({
          fetch: family({
            windows: [{ max: 6, periodSec: 4, used: 2, rule: 'Ip', backgroundMax: 4 }],
          }),
          exchange: family({ queued: 9 }),
          search: family({ queued: 1, nextSlotMs: 2100 }),
        }),
      ),
    );

    expect(view).toEqual({
      kind: 'families',
      limited: true,
      families: [
        {
          family: 'search',
          waiting: true,
          nextSlot: 'next slot in 3 s',
          nextSec: 3,
          queued: 1,
          rules: [
            { text: '1 / 3 over 5s (Account)', full: false, used: 1, max: 3 },
            { text: '15 / 15 over 60s (Ip)', full: true, used: 15, max: 15 },
          ],
        },
        {
          family: 'fetch',
          waiting: false,
          nextSlot: 'next slot free',
          nextSec: 0,
          queued: 0,
          rules: [{ text: '2 / 6 over 4s (Ip)', full: false, used: 2, max: 6 }],
        },
      ],
    });
  });

  it('a gate longer than the next slot is the wait, a family queued behind a free slot is waiting, and no bank or no search family says so', () => {
    const gated = bankLimitsOf(
      status(bank({ search: family({ gatedMs: 60000, nextSlotMs: 1000 }) })),
    );
    expect(gated.kind === 'families' ? gated.families[0]?.nextSlot : null).toBe(
      'next slot in 60 s',
    );
    const queued = bankLimitsOf(status(bank({ fetch: family({ queued: 2 }) })));
    expect(queued).toMatchObject({ kind: 'families', limited: true });

    expect(bankLimitsOf(status(null))).toEqual({
      kind: 'unavailable',
      text: 'the daemon answered with no bank',
    });
    expect(bankLimitsOf(status(bank({ exchange: family({}) })))).toEqual({
      kind: 'unavailable',
      text: 'the bank holds no search or fetch family',
    });
  });
});

const answering =
  (reply: { status: number; text: string } | Error, paths: string[] = []): DoorFetch =>
  async (path, init) => {
    paths.push(`${init.method} ${path}`);
    if (reply instanceof Error) {
      throw reply;
    }
    return Promise.resolve({ status: reply.status, text: async () => Promise.resolve(reply.text) });
  };

/** A bank whose fullest search window holds `used` of 15 over 60 s, its next slot in `nextSlotMs`. */
const searches = (used: number, nextSlotMs = 0): Budget =>
  bank({
    search: family({
      nextSlotMs,
      windows: [
        { max: 600, periodSec: 10_800, used: 30, rule: 'Ip', backgroundMax: 300 },
        { max: 15, periodSec: 60, used, rule: 'Ip', backgroundMax: 12 },
      ],
    }),
  });

type Line = BankIdentitiesAnswer['identities'][number];
const other = (id: string, budget: Budget): Line => ({
  ...{ id, exit: 'proxied', module: 'fixture-module', verdict: null, bank: budget },
});

describe('the limits over several lines', () => {
  const home = searches(15, 3500);
  const HOME: Line = { id: 'own', exit: 'direct', module: null, verdict: null, bank: home };

  it('a family reads as its soonest line, with one row per line: its fullest window, and its wait only when it has one', () => {
    const view = bankLimitsOf(status(home), [
      HOME,
      other('a-1', searches(15, 9000)),
      other('a-2', searches(4)),
    ]);

    expect(view).toMatchObject({
      limited: false,
      families: [
        {
          ...{ family: 'search', waiting: false, nextSlot: 'next slot free' },
          rules: [
            { text: 'home: 15 / 15 over 60s (Ip), next slot in 4 s', full: true },
            { text: 'a-1: 15 / 15 over 60s (Ip), next slot in 9 s', full: true },
            { text: 'a-2: 4 / 15 over 60s (Ip)', full: false },
          ],
        },
      ],
    });
    expect(limitLinesOf(view)).toEqual([
      { text: '4 of 15 trade searches used on a-2', waiting: false },
    ]);
  });

  it('with no line free the family is limited and waits for the soonest of them', () => {
    const view = bankLimitsOf(status(home), [HOME, other('a-1', searches(15, 2000))]);

    expect(view).toMatchObject({ limited: true, families: [{ nextSlot: 'next slot in 2 s' }] });
    expect(limitLinesOf(view)).toEqual([
      { text: '15 of 15 trade searches used on a-1, next in 2 s', waiting: true },
    ]);
  });

  it('a line that is not ready is no line: with none left but home the view is the home one', () => {
    const notReady: Line = { ...other('a-1', searches(0)), ready: false };

    expect(bankLimitsOf(status(home), [HOME, notReady])).toEqual(bankLimitsOf(status(home)));
  });

  it('the lines are read from main only when the status counts another identity, and home alone stands when that read fails', async () => {
    const counted = { ...status(home), plugins: { ready: 1, failed: 0, off: 0, identities: 1 } };
    const lines: BankIdentitiesAnswer = {
      modules: [],
      identities: [HOME, other('a-1', searches(4))],
    };
    const paths: string[] = [];
    const main =
      (linesStatus: number): DoorFetch =>
      async (path) => {
        paths.push(path);
        const [code, body] = path === '/ew/status' ? [200, counted] : [linesStatus, lines];
        return Promise.resolve({
          status: code,
          text: async () => Promise.resolve(JSON.stringify(body)),
        });
      };

    expect(await readBankLimits(main(200))).toMatchObject({ limited: false });
    expect(paths).toEqual(['/ew/status', '/ew/bank/identities']);
    expect(await readBankLimits(main(502))).toEqual(bankLimitsOf(status(home)));
    const rejecting: DoorFetch = async (path, init) =>
      path === '/ew/status'
        ? main(200)(path, init)
        : Promise.reject(new TypeError('Failed to fetch'));
    expect(await readBankLimits(rejecting)).toEqual(bankLimitsOf(status(home)));
  });
});

describe('readBankLimits', () => {
  it('asks GET /ew/status on main, reads its bank, and turns a refusal, an unreadable answer or no answer into the unavailable line', async () => {
    const paths: string[] = [];
    const ok = await readBankLimits(
      answering({ status: 200, text: JSON.stringify(status(bank({ search: family({}) }))) }, paths),
    );
    expect(paths).toEqual(['GET /ew/status']);
    expect(ok).toMatchObject({ kind: 'families', limited: false });

    await expect(
      readBankLimits(
        answering({ status: 502, text: '{"ok":false,"error":"daemon unavailable: stamp"}' }),
      ),
    ).resolves.toEqual({ kind: 'unavailable', text: 'daemon unavailable: stamp' });
    await expect(readBankLimits(answering({ status: 200, text: '{}' }))).resolves.toEqual({
      kind: 'unavailable',
      text: 'the daemon status did not parse',
    });
    await expect(readBankLimits(answering(new Error('connection refused')))).resolves.toEqual({
      kind: 'unavailable',
      text: 'no answer from the overlay: connection refused',
    });
  });
});

describe('useBankLimits', () => {
  // Vue's mount arms a timer of its own: the unit layer runs it on the fake clock.
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads while shown, again each second, and stops when hidden or unmounted', async () => {
    const paths: string[] = [];
    const fetch = answering(
      { status: 200, text: JSON.stringify(status(bank({ search: family({}) }))) },
      paths,
    );
    const shown = ref(false);
    let view: { readonly value: BankLimitsView | null } = { value: null };
    const timers: { fn: () => void; id: number }[] = [];
    let nextId = 1;
    const clock = {
      every: (fn: () => void): number => {
        const id = nextId++;
        timers.push({ fn, id });
        return id;
      },
      stop: (id: number): void => {
        const at = timers.findIndex((t) => t.id === id);
        if (at !== -1) {
          timers.splice(at, 1);
        }
      },
    };
    const tick = async (): Promise<void> => {
      for (const t of [...timers]) {
        t.fn();
      }
      await vi.advanceTimersByTimeAsync(0);
    };
    const Host = defineComponent({
      setup() {
        view = useBankLimits(() => shown.value, { fetch, clock });
        return () => h('div');
      },
    });
    const wrapper = mount(Host);
    await tick();
    expect(paths).toEqual([]);

    shown.value = true;
    await wrapper.vm.$nextTick();
    await tick();
    expect(paths.length).toBeGreaterThanOrEqual(1);
    expect(view.value?.kind).toBe('families');
    const afterShow = paths.length;
    await tick();
    expect(paths).toHaveLength(afterShow + 1);

    shown.value = false;
    await wrapper.vm.$nextTick();
    expect(timers).toEqual([]);
    expect(view.value).toBeNull();

    shown.value = true;
    await wrapper.vm.$nextTick();
    expect(timers).toHaveLength(1);
    wrapper.unmount();
    expect(timers).toEqual([]);
  });
});
