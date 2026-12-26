// @layer unit. S15b AC28, R25: My market mounted with game poe1 reads its game's listings (S31 R3), over a HUB_DEPS fake.
// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'; // eslint-disable-line no-restricted-imports, local/unit-layer-io -- a read only: the contracts' recorded answers, as the shell's tests read them
import { join } from 'node:path';
import { parseJsonText } from '@exile-workbench/contracts';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { fakeDaemon, ok, statusOf } from '../../hub-daemon.testing.ts';
import type { HubRead } from '../../shell/api.ts';
import { HUB_DEPS, type HubDeps } from '../../shell/deps.ts';
import MyMarketScreen from './MyMarketScreen.vue';

const REPO = join(import.meta.dirname, '../../../../../../');

const fixture = (repoPath: string): unknown => {
  const read = parseJsonText(readFileSync(join(REPO, repoPath), 'utf8'));
  if (!read.ok) {
    throw new Error(`${repoPath} is not JSON: ${read.error}`);
  }
  return read.value;
};

// The contracts' status fixture with the PoE2 league set and both workers on.
const statusBody = (league: string): unknown => {
  const parsed = fixture('packages/contracts/fixtures/status/m1.json');
  const status =
    typeof parsed === 'object' && parsed !== null && 'status' in parsed ? parsed.status : {};
  const base = typeof status === 'object' && status !== null ? status : {};
  const config = 'config' in base && typeof base.config === 'object' ? base.config : {};
  const rows = 'workers' in base && Array.isArray(base.workers) ? base.workers : [];
  const template: unknown = rows[0];
  const row = typeof template === 'object' && template !== null ? template : {};
  return {
    ...base,
    config: { ...config, poe2League: league },
    workers: [
      { ...row, name: 'shop-watch-poe2', enabled: true },
      { ...row, name: 'market-watch-poe2', enabled: true },
    ],
  };
};

const openAt = (hash: string): void => {
  window.location.hash = hash;
  window.dispatchEvent(new HashChangeEvent('hashchange'));
};

// Vue's dev build arms a devtools timer at its first mount.
beforeEach(() => {
  vi.useFakeTimers();
  openAt('#/sell/my-market');
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

// Deps that record every read and fetch and answer down.
const recordingDeps = (): HubDeps & { calls: string[] } => {
  const calls: string[] = [];
  return {
    read: async <T>(path: string): Promise<HubRead<T>> => {
      calls.push(`read ${path}`);
      return Promise.resolve({ kind: 'down', cause: 'no daemon in this test' });
    },
    fetch: async (path) => {
      calls.push(`fetch ${path}`);
      return Promise.reject(new Error('no daemon in this test'));
    },
    on: (kind) => {
      calls.push(`on ${kind}`);
      return () => undefined;
    },
    onResync: () => () => undefined,
    calls,
  };
};

const poe1Screen = (deps: HubDeps) =>
  mount(MyMarketScreen, {
    props: { game: 'poe1', query: {} },
    global: { provide: { [HUB_DEPS]: deps } },
  });

describe('my market screen', () => {
  it('mounted with game poe1 over a HUB_DEPS fake it reads status then the PoE1 listings', async () => {
    const market = fixture('packages/contracts/fixtures/market-watch/my-market.json');
    const { deps, paths } = fakeDaemon((path) =>
      ok(path === '/status' ? statusOf({ poe1League: 'Mercenaries' }) : market),
    );

    const wrapper = poe1Screen(deps);
    await vi.advanceTimersByTimeAsync(0);

    expect(paths).toEqual([
      '/status',
      '/my-market?game=poe1&league=Mercenaries',
      '/hub/data/my-market/items?game=poe1&league=Mercenaries',
    ]);
    wrapper.unmount();
  });

  it('TS-MOD-25: an answer cut at its cap shows the newest 10,000 listings Badge, a whole one none', async () => {
    const market = fixture('packages/contracts/fixtures/market-watch/my-market.json');
    const cut = parseJsonText(JSON.stringify(market).replace(/\}$/u, ',"truncated":true}'));
    let answer: unknown = market;
    const { deps } = fakeDaemon((path) =>
      ok(path === '/status' ? statusOf({ poe1League: 'Mercenaries' }) : answer),
    );
    const wrapper = poe1Screen(deps);
    await vi.advanceTimersByTimeAsync(0);
    expect(wrapper.text()).not.toContain('newest 10,000 listings');

    answer = cut.ok ? cut.value : null;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(wrapper.text()).toContain('newest 10,000 listings');
    wrapper.unmount();
  });

  it('a failed read counts no group', async () => {
    const { deps } = fakeDaemon(() => ({ kind: 'down', cause: 'off' }));
    const wrapper = poe1Screen(deps);
    await vi.advanceTimersByTimeAsync(0);
    expect(wrapper.get('[aria-label="triage"]').text()).not.toContain('0');
    wrapper.unmount();
  });

  it('a blank filter is none and spaces round a name stay out of the address', async () => {
    const market = fixture('packages/contracts/fixtures/market-watch/my-market.json');
    const { deps } = fakeDaemon((path) =>
      ok(path === '/status' ? statusOf({ poe1League: 'Mercenaries' }) : market),
    );
    const wrapper = poe1Screen(deps);
    await vi.advanceTimersByTimeAsync(0);
    const field = wrapper.get<HTMLInputElement>('input[type="search"]');
    await field.setValue(' ');
    expect(window.location.hash).not.toContain('q=');
    await field.setValue('ring ');
    expect(window.location.hash).toMatch(/q=ring(&|$)/u);
    expect(field.element.value).toBe('ring ');
    openAt('#/sell/my-market');
    await vi.advanceTimersByTimeAsync(0);
    expect(field.element.value).toBe('');
    wrapper.unmount();
  });

  it('a verdict with no badge is a keyboard stop whose tooltip holds the whole reason', async () => {
    const status = statusOf({ poe1League: 'Mercenaries' });
    const market = fixture('packages/contracts/fixtures/market-watch/my-market.json');
    const fake = fakeDaemon((path) => ok(path === '/status' ? status : market));
    const wrapper = mount(MyMarketScreen, {
      attachTo: document.body,
      global: { provide: { [HUB_DEPS]: fake.deps } },
      props: { game: 'poe1', query: {} },
    });
    await vi.advanceTimersByTimeAsync(0);
    const reason = 'not priced yet';
    const stop = wrapper.findAll('[tabindex="0"]').find((node) => node.text() === reason);
    await stop?.trigger('focus');
    await vi.advanceTimersByTimeAsync(0);
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain(reason);
    wrapper.unmount();
  });

  it('the group chosen on the first answer stays when a later refresh fills an earlier group', async () => {
    const market = fixture('packages/contracts/fixtures/market-watch/my-market.json');
    // The sold overpriced row back on sale: Need action gains it on the refresh.
    const unsold = parseJsonText(
      JSON.stringify(market).replace(
        '"sold":{"at":1793106000000,"amount":3,"currency":"exalted"}',
        '"sold":null',
      ),
    );
    let answer: unknown = market;
    const { deps } = fakeDaemon((path) =>
      ok(path === '/status' ? statusOf({ poe1League: 'Mercenaries' }) : answer),
    );
    const wrapper = poe1Screen(deps);
    await vi.advanceTimersByTimeAsync(0);
    const pressed = () =>
      wrapper
        .findAll('button')
        .filter((b) => b.attributes('aria-pressed') === 'true')
        .map((b) => b.text());
    expect(pressed()).toEqual(['No verdict 1']);

    answer = unsold.ok ? unsold.value : null;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(wrapper.text()).toContain('Need action 1');
    expect(pressed()).toEqual(['No verdict 1']);
    wrapper.unmount();
  });

  it('a filter with no match names itself and clears, and the group, the words and the sort stay in the address', async () => {
    const market = fixture('packages/contracts/fixtures/market-watch/my-market.json');
    const { deps } = fakeDaemon((path) =>
      ok(path === '/status' ? statusOf({ poe1League: 'Mercenaries' }) : market),
    );
    const mounted = async () => {
      const wrapper = mount(MyMarketScreen, {
        props: { game: 'poe1', query: {} },
        global: { provide: { [HUB_DEPS]: deps } },
        attachTo: document.body,
      });
      await vi.advanceTimersByTimeAsync(0);
      return wrapper;
    };
    const wrapper = await mounted();
    const button = (label: string) => wrapper.findAll('button').find((b) => b.text() === label);
    await wrapper
      .findAll('button')
      .find((b) => b.text().startsWith('All'))
      ?.trigger('click');
    await button('Ask')?.trigger('click');
    await wrapper.get('input[type="search"]').setValue('zzz');
    expect(wrapper.text()).toContain('no item here matches the filter');
    expect(wrapper.text()).not.toContain('no listing in this group');
    wrapper.unmount();
    expect(window.location.hash).toContain('group=all');
    expect(window.location.hash).toContain('q=zzz');
    expect(window.location.hash).toContain('sort=ask');

    openAt(window.location.hash.replace('q=zzz', 'q=a1b2'));
    const again = await mounted();
    expect(again.text()).toContain('a1b2c3d4e5f6');
    expect(again.text()).not.toContain('f6e5d4c3b2a1');
    await again.get('input[type="search"]').setValue('zzz');
    await again
      .findAll('button')
      .find((b) => b.text() === 'Clear the filter')
      ?.trigger('click');
    expect(again.text()).toContain('f6e5d4c3b2a1');
    again.unmount();
  });

  it('mounted with game poe2 over recorded answers it reads status, my-market and the items once and paints the triage, and All lists both rows', async () => {
    const bodies: Readonly<Record<string, unknown>> = {
      '/status': statusBody('Rise of the Abyssal'),
      '/my-market': fixture('packages/contracts/fixtures/market-watch/my-market.json'),
      '/hub/data/my-market/items': fixture('packages/contracts/fixtures/sell/my-market-items.json'),
    };
    const paths: string[] = [];
    const deps: HubDeps = {
      ...recordingDeps(),
      read: async <T>(path: string, schema: z.ZodType<T>): Promise<HubRead<T>> => {
        paths.push(path);
        const parsed = schema.safeParse(bodies[path.split('?')[0] ?? '']);
        return Promise.resolve(
          parsed.success
            ? { kind: 'ok', status: 200, value: parsed.data }
            : { kind: 'unparsed', detail: parsed.error.message },
        );
      },
    };
    const wrapper = mount(MyMarketScreen, {
      props: { game: 'poe2', query: {} },
      global: { provide: { [HUB_DEPS]: deps } },
      attachTo: document.body,
    });
    await vi.advanceTimersByTimeAsync(0);

    expect(paths.map((p) => p.split('?')[0])).toEqual([
      '/status',
      '/my-market',
      '/hub/data/my-market/items',
    ]);
    expect(wrapper.text()).toContain('Need action');
    // Need action is empty: the first non-empty group, No verdict, shows until the user picks one.
    const pressed = wrapper
      .findAll('button')
      .filter((b) => b.attributes('aria-pressed') === 'true');
    expect(pressed.map((b) => b.text())).toEqual(['No verdict 1']);
    expect(wrapper.text()).toContain('f6e5d4c3b2a1');
    expect(wrapper.text()).not.toContain('a1b2c3d4e5f6');
    const all = wrapper.findAll('button').find((b) => b.text().startsWith('All'));
    await all?.trigger('click');
    await vi.advanceTimersByTimeAsync(0);
    expect(wrapper.text()).toContain('a1b2c3d4e5f6');
    expect(wrapper.text()).toContain('f6e5d4c3b2a1');
    wrapper.unmount();
  });
});
