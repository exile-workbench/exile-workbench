// @layer unit. S31 AC10, R10: the Budget screen's rows of the other bank identities, in both games (D25).
// @vitest-environment happy-dom
import type { BankIdentitiesAnswer, BankStatus } from '@exile-workbench/contracts';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDaemon, ok, statusOf, type Reply } from '../../hub-daemon.testing.ts';
import { HUB_DEPS } from '../../shell/deps.ts';
import BudgetScreen from './BudgetScreen.vue';

const family = (gatedMs: number) => ({
  windows: [{ max: 5, periodSec: 10, used: 1, rule: 'Ip', backgroundMax: 2 }],
  queued: 0,
  gatedMs,
  spend: { overlay: 1 },
  tooManyRequests: 0,
  foreignSpend: 0,
  nextSlotMs: 0,
});

const bank = (identity: string, used: number, gated: 'gated' | 'free'): BankStatus => ({
  identity,
  families: { search: family(gated === 'gated' ? 60_000 : 0), fetch: family(0) },
  backgroundSearches: { max: 8, periodSec: 3600, used, reserved: 0, resetMs: 0 },
  incidents: [],
  persisted: { lastStoredMs: null, consecutiveFailures: 0 },
  guard: { verdict: 'allow', atMs: null },
});

const identities = (others: 'two' | 'none'): BankIdentitiesAnswer => {
  const module = 'fixture-module';
  const own = {
    id: 'own',
    exit: 'direct',
    module: null,
    verdict: 'allow',
    bank: bank('own', 2, 'free'),
  } as const;
  const rest = [
    { id: 'a-1', exit: 'proxied', module, verdict: null, bank: bank('a-1', 3, 'gated') },
    { id: 'a-2', exit: 'proxied', module, verdict: 'unreadable', bank: bank('a-2', 0, 'free') },
  ] as const;
  return { modules: [], identities: others === 'two' ? [own, ...rest] : [own] };
};

const settle = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
};

const mounted = async (game: 'poe1' | 'poe2', answer: () => Reply | Promise<Reply>) => {
  const daemon = fakeDaemon(async (path) =>
    path === '/status' ? ok(statusOf({ budget: bank('own', 2, 'free') })) : answer(),
  );
  const wrapper = mount(BudgetScreen, {
    props: { game, query: {} },
    global: { provide: { [HUB_DEPS]: daemon.deps } },
  });
  await settle();
  const rows = (): readonly (readonly string[])[] =>
    wrapper
      .findAll('table[aria-label="other identities"] tbody tr')
      .map((r) => r.findAll('td').map((c) => c.text()));
  return { ...daemon, wrapper, rows };
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('Budget identities', () => {
  it("with /bank/identities answering the default identity and two others the screen shows today's view plus two rows of id, background searches used of 8 and gated families, and with the default only no extra row", async () => {
    const two = await mounted('poe1', () => ok(identities('two')));
    expect(two.paths).toEqual(['/status', '/bank/identities']);
    expect(two.wrapper.text()).toContain('2 / 8 per 1 h');
    expect(two.rows()).toEqual([
      ['a-1', '3 / 8', 'search'],
      ['a-2', '0 / 8', '—'],
    ]);
    two.wrapper.unmount();

    const none = await mounted('poe1', () => ok(identities('none')));
    expect(none.rows()).toEqual([]);
    expect(none.wrapper.text()).not.toContain('Other identities');
    expect(none.wrapper.text()).toContain('2 / 8 per 1 h');
    none.wrapper.unmount();
  });

  it("a refused read says not read beside today's view, and the next answer replaces it", async () => {
    const answers: Reply[] = [{ kind: 'refused', status: 503, error: null }];
    const { wrapper, rows } = await mounted('poe2', () => answers.shift() ?? ok(identities('two')));
    expect(rows()).toEqual([]);
    expect(wrapper.text()).toContain('Other identities');
    expect(wrapper.text()).toContain('not read: HTTP 503');
    expect(wrapper.text()).toContain('2 / 8 per 1 h');
    await vi.advanceTimersByTimeAsync(5000);
    expect(rows()).toHaveLength(2);
    expect(wrapper.text()).not.toContain('not read');
    wrapper.unmount();
  });

  it('both games show the same rows, a switch asks nothing, and one read runs at a time', async () => {
    const held = Promise.withResolvers<Reply>();
    const answers: (Reply | Promise<Reply>)[] = [ok(identities('two')), held.promise];
    const { wrapper, paths, rows } = await mounted(
      'poe2',
      async () => answers.shift() ?? ok(identities('none')),
    );
    expect(rows()).toHaveLength(2);
    await wrapper.setProps({ game: 'poe1' });
    expect(rows()).toHaveLength(2);
    expect(paths).toEqual(['/status', '/bank/identities']);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(paths.filter((p) => p === '/bank/identities')).toHaveLength(2);
    held.resolve(ok(identities('none')));
    await settle();
    expect(rows()).toEqual([]);
    expect(wrapper.text()).not.toContain('Other identities');
    wrapper.unmount();
  });
});
