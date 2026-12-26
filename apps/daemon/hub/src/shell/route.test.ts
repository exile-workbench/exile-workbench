// @layer unit. S14 AC25, R22: the route parses, lands on the first shown screen when it names none, takes the game from the hash, the stored pick or PoE2, and a game switch replaces the hash and stores the pick.
// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import { useHubGame } from './game.ts';
import { navOf, type RegisteredScreen } from './nav.ts';
import { hashOf, initialGame, landing, parseRoute, useHubRoute } from './route.ts';

const screen = (id: string, section: RegisteredScreen['section']): RegisteredScreen => ({
  id,
  section,
  title: id,
  games: ['poe1', 'poe2'],
  noData: {},
  module: 'm',
});

const NAV = navOf([screen('a', 'sell'), screen('b', 'run')], ['b', 'a'], 'poe2');

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('route', () => {
  it('parses #/sell/a, lands #/run/a and #/sell/zzz on the first shown screen, reads game and query from the hash, falls back to the stored pick then poe2, and a switch calls replaceState and stores the pick', async () => {
    expect(parseRoute('#/sell/a')).toEqual({ section: 'sell', id: 'a', query: {}, game: null });
    expect(landing(parseRoute('#/sell/a'), NAV)?.id).toBe('a');
    expect(landing(parseRoute('#/run/a'), NAV)?.id).toBe('a');
    expect(landing(parseRoute('#/sell/zzz'), NAV)?.id).toBe('a');
    expect(landing(parseRoute(''), [])).toBeUndefined();

    const routed = parseRoute('#/sell/a?game=poe1&x=1');
    expect(routed).toEqual({ section: 'sell', id: 'a', query: { x: '1' }, game: 'poe1' });
    expect(parseRoute('#/sell/a?game=poe3').game).toBeNull();

    expect(initialGame('poe1', 'poe2')).toBe('poe1');
    expect(initialGame(null, 'poe1')).toBe('poe1');
    expect(initialGame(null, null)).toBe('poe2');
    expect(initialGame(null, 'junk')).toBe('poe2');
    expect(hashOf('sell', 'a', { x: '1' }, 'poe2')).toBe('#/sell/a?game=poe2&x=1');

    window.location.hash = '#/sell/a?x=1';
    const replace = vi.spyOn(window.history, 'replaceState');
    const push = vi.spyOn(window.history, 'pushState');
    const shell = mount(
      defineComponent({
        setup: () => {
          const hub = useHubGame();
          const route = useHubRoute();
          return () =>
            h('div', [
              h('span', { class: 'game' }, hub.game.value),
              h(
                'button',
                {
                  class: 'one',
                  onClick: () => {
                    hub.setGame('poe1');
                  },
                },
                'PoE1',
              ),
              h('button', {
                class: 'filter',
                onClick: () => {
                  route.setQuery({ x: '2' }, 'replace');
                },
              }),
              h('button', {
                class: 'push',
                onClick: () => {
                  route.setQuery({ x: '3' }, 'push');
                },
              }),
            ]);
        },
      }),
    );
    expect(shell.find('.game').text()).toBe('poe2');

    await shell.find('.one').trigger('click');
    expect(replace).toHaveBeenLastCalledWith(null, '', '#/sell/a?game=poe1&x=1');
    expect(localStorage.getItem('hub-game')).toBe('poe1');

    await shell.find('.filter').trigger('click');
    expect(replace).toHaveBeenLastCalledWith(null, '', '#/sell/a?game=poe1&x=2');
    expect(push).not.toHaveBeenCalled();
    await shell.find('.push').trigger('click');
    expect(push).toHaveBeenCalledWith(null, '', '#/sell/a?game=poe1&x=3');
  });

  it('the query follows a pushed query and then a popstate back', async () => {
    // The page route is one per page: a popstate brings it to this test's start.
    window.history.replaceState(null, '', '#/sell/a?x=1');
    window.dispatchEvent(new PopStateEvent('popstate'));
    const shell = mount(
      defineComponent({
        setup: () => {
          const route = useHubRoute();
          return () =>
            h('div', [
              h('span', { class: 'x' }, route.query.value['x'] ?? ''),
              h('button', {
                class: 'push',
                onClick: () => {
                  route.setQuery({ x: '3' }, 'push');
                },
              }),
            ]);
        },
      }),
    );
    expect(shell.find('.x').text()).toBe('1');
    await shell.find('.push').trigger('click');
    expect(shell.find('.x').text()).toBe('3');

    window.history.replaceState(null, '', '#/sell/a?x=7');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await shell.vm.$nextTick();
    expect(shell.find('.x').text()).toBe('7');
  });
});
