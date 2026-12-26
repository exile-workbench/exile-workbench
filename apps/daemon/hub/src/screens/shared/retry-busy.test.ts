// @layer unit. S14 R31: the Retry of a failed read says it is under way on every screen whose read is a loader's.
// @vitest-environment happy-dom
import type { HubGame } from '@exile-workbench/contracts';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Component } from 'vue';
import { fakeDaemon, type Reply } from '../../hub-daemon.testing.ts';
import { HUB_DEPS } from '../../shell/deps.ts';
import MyMarketScreen from '../my-market/MyMarketScreen.vue';
import SalesScreen from '../sales/SalesScreen.vue';
import SnapshotsScreen from '../snapshots/SnapshotsScreen.vue';
import StashScreen from '../stash/StashScreen.vue';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const SCREENS: readonly (readonly [string, Component])[] = [
  ['My market', MyMarketScreen],
  ['Sales', SalesScreen],
  ['Stash', StashScreen],
  ['Snapshots', SnapshotsScreen],
] as const;

it.each(SCREENS)('%s: a pressed Retry reads Retrying until its answer', async (_name, screen) => {
  const down: Reply = { kind: 'down', cause: 'off' };
  const second = Promise.withResolvers<Reply>();
  const asked = { count: 0 };
  const { deps } = fakeDaemon(async () => {
    asked.count += 1;
    return asked.count === 1 ? Promise.resolve(down) : second.promise;
  });
  const game: HubGame = 'poe1';
  const wrapper = mount(screen, {
    props: { game, query: {} },
    global: { provide: { [HUB_DEPS]: deps } },
  });
  await vi.advanceTimersByTimeAsync(0);
  const retry = () => wrapper.get('[role="alert"] button');
  expect(retry().text()).toBe('Retry');
  await retry().trigger('click');
  expect(retry().text()).toBe('Retrying');
  second.resolve(down);
  await vi.advanceTimersByTimeAsync(0);
  expect(retry().text()).toBe('Retry');
  wrapper.unmount();
});
