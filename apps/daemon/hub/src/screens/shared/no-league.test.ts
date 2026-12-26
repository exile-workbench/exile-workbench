// @layer unit. S15b R27, S15c R28: the one line of a screen without a league, and its link to the Configure page of that game.
// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureUrl } from '../../shell/configure-url.ts';
import NoLeague from './NoLeague.vue';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('a screen without a league', () => {
  it('says where Configure is and links to it', () => {
    const line = mount(NoLeague, { props: { game: 'poe2' } });
    expect(line.get('[role="alert"]').text()).toContain(
      'no PoE2 league is set, pick it here: tray icon, Configure Exile Workbench...',
    );
    expect(line.get('a').attributes('href')).toBe('/hub/launcher.html?game=poe2');
    expect(configureUrl('poe1')).toBe('/hub/launcher.html?game=poe1');
    line.unmount();
  });
});
