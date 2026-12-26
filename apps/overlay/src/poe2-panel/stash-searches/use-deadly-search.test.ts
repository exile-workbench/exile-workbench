// @layer module. S6 R53, AC56: when the widget asks for the dangers (on the screen, again while they are measured or after a failure; for a hotkey at load and at each focus of the overlay; else never), that button and hotkey take one text, and what a failed read leaves.
// @vitest-environment happy-dom
import { fakeClock } from '@exile-workbench/config/testing';
import type { WaystoneDangers } from '@exile-workbench/contracts/pob';
import type { DoorFetch } from '@exile-workbench/price-panel/adapter';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, reactive } from 'vue';
import { DEADLY_SEARCH, NO_DEADLY_SEARCH } from './searches.ts';
import { hostless } from '../poe2-adapter.ts';
import { setPanelHost } from '../quick/quick-config.ts';
import { deadlySlot, shownSearch, useDeadlySearch } from './use-deadly-search.ts';

const OK = {
  status: 'ok',
  build: { name: 'Oracle, Comet', level: 92, importedAt: '2026-12-24T07:00:00.000Z' },
  modifiers: [{ line: 'x', search: 'Damage as Extra Chaos', hitsLostPct: 32.1 }],
  unmeasured: 25,
} as const satisfies WaystoneDangers;
const MEASURING = { status: 'measuring', done: 1, all: 19 } as const satisfies WaystoneDangers;
const BUILDS = String.raw`"Waystone \(Tier" "Damage as Extra Chaos"`;
const MINE = { name: '', text: 'Tier 12', hotkey: 'F2' } as const;

describe('the deadly search in the stash-search widget', () => {
  const unmounts: (() => void)[] = [];
  afterEach(() => {
    for (const unmount of unmounts.splice(0)) {
      unmount();
    }
    setPanelHost(null);
  });

  const rig = (answers: readonly (WaystoneDangers | number)[], hotkey: string | null = null) => {
    const ready: { again: () => void } = { again: () => undefined };
    setPanelHost({
      ...hostless(),
      deadly: deadlySlot(),
      onDaemonReady: (listener) => {
        ready.again = listener;
        return () => {
          ready.again = () => undefined;
        };
      },
    });
    const left = [...answers];
    const fetch = vi.fn<DoorFetch>(async () => {
      const next = left.length > 1 ? left.shift() : left[0];
      const status = typeof next === 'number' ? next : 200;
      return Promise.resolve({ status, text: async () => Promise.resolve(JSON.stringify(next)) });
    });
    const time = fakeClock({ startMs: Date.parse('2026-12-24T08:00:00.000Z') });
    const widget = reactive<{
      isShown: boolean;
      isFocused: boolean;
      hasHotkeys: boolean;
      entries: { name: string; text: string; hotkey: string | null }[];
    }>({
      isShown: false,
      isFocused: false,
      hasHotkeys: true,
      entries: [{ ...DEADLY_SEARCH, hotkey }, MINE],
    });
    const onHotkeyText = vi.fn();
    const wrapper = mount(
      defineComponent({
        setup: () => {
          const shown = useDeadlySearch(
            {
              isShown: () => widget.isShown,
              isFocused: () => widget.isFocused,
              hasHotkeys: () => widget.hasHotkeys,
              entries: () => widget.entries,
              onHotkeyText,
            },
            { fetch, clock: { nowMs: time.clock.now, after: time.clock.setTimer } },
          );
          return () => h('p', widget.entries.map((entry) => shown(entry).name).join(' + '));
        },
      }),
    );
    unmounts.push(() => {
      wrapper.unmount();
    });
    return { fetch, time, widget, onHotkeyText, wrapper, ready };
  };

  it('asks once the widget is on the screen, again while it is measured, and then shows his build', async () => {
    const { fetch, time, widget, wrapper } = rig([MEASURING, MEASURING, OK]);
    await flushPromises();
    expect(fetch).not.toHaveBeenCalled();

    widget.isShown = true;
    await flushPromises();
    expect(fetch.mock.calls.map(([path]) => path)).toEqual(['/ew/waystone/dangers']);
    expect(shownSearch(DEADLY_SEARCH)).toEqual({
      ...DEADLY_SEARCH,
      notes: ['Fixed list until your build is measured, 1 of 19'],
    });

    await time.advance(3000);
    await flushPromises();
    await time.advance(3000);
    await flushPromises();
    expect(wrapper.text()).toBe('Deadly for your build + Tier 12');
    expect(shownSearch(DEADLY_SEARCH).text).toBe(BUILDS);
    await time.advance(60_000);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('S40 R31: shows the held build and follows the character once it is imported anew', async () => {
    const old = { ...OK, build: { ...OK.build, level: 65, refresh: 'running' } } as const;
    const { fetch, time, widget } = rig([old, old, OK]);
    widget.isShown = true;
    await flushPromises();
    expect(shownSearch(DEADLY_SEARCH).notes[0]).toContain('level 65');

    await time.advance(3000);
    await flushPromises();
    await time.advance(3000);
    await flushPromises();
    expect(shownSearch(DEADLY_SEARCH).notes[0]).toContain(`level ${String(OK.build.level)}`);
    await time.advance(60_000);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('stops asking once it is hidden, and asks anew at the next opening', async () => {
    const { fetch, time, widget } = rig([MEASURING]);
    widget.isShown = true;
    await flushPromises();
    widget.isShown = false;
    await flushPromises();
    await time.advance(60_000);
    expect(fetch).toHaveBeenCalledTimes(1);

    widget.isShown = true;
    await flushPromises();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('never asks for a widget without the ready entry', async () => {
    const { fetch, widget } = rig([OK]);
    widget.entries = [{ ...DEADLY_SEARCH, name: 'Bad maps', hotkey: null }, MINE];
    widget.isShown = true;
    await flushPromises();

    expect(fetch).not.toHaveBeenCalled();
  });

  it('follows the build for the ready search without the deadly modifiers alone', async () => {
    const { fetch, widget, wrapper } = rig([OK]);
    widget.entries = [{ ...NO_DEADLY_SEARCH, hotkey: null }, MINE];
    widget.isShown = true;
    await flushPromises();

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).toBe('No deadly mods for your build + Tier 12');
    expect(shownSearch(NO_DEADLY_SEARCH).text).toBe(
      String.raw`"Waystone \(Tier" "!Unidentified|Damage as Extra Chaos"`,
    );
  });

  it('reads for a hotkey at load, when the daemon starts and at each focus, once each, with the widget never open', async () => {
    const other = { ...OK, modifiers: [{ ...OK.modifiers[0], search: 'Shocked Ground' }] } as const;
    const { fetch, time, widget, onHotkeyText, ready } = rig([502, MEASURING, OK, other], 'F5');
    await flushPromises();
    expect(fetch).toHaveBeenCalledTimes(1);

    ready.again();
    await flushPromises();
    await time.advance(60_000);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(onHotkeyText).not.toHaveBeenCalled();

    widget.isFocused = true;
    await flushPromises();
    expect(shownSearch(DEADLY_SEARCH).text).toBe(BUILDS);
    widget.isFocused = false;
    await flushPromises();
    await time.advance(60_000);
    expect(fetch).toHaveBeenCalledTimes(3);

    // Another build was imported meanwhile.
    widget.isFocused = true;
    await flushPromises();
    expect(shownSearch(DEADLY_SEARCH).text).toBe(
      BUILDS.replace('Damage as Extra Chaos', 'Shocked Ground'),
    );
    expect(onHotkeyText).toHaveBeenCalledTimes(2);
  });

  it('reads nothing while hidden without a hotkey, or with the hotkeys off', async () => {
    const without = rig([OK]);
    without.widget.isFocused = true;
    without.ready.again();
    await flushPromises();
    expect(without.fetch).not.toHaveBeenCalled();

    const off = rig([OK], 'F5');
    off.widget.hasHotkeys = false;
    off.widget.isFocused = true;
    off.ready.again();
    await flushPromises();
    // The one at load.
    expect(off.fetch).toHaveBeenCalledTimes(1);
  });

  it('reads again after a failure while it is on the screen, slower than while measuring', async () => {
    const { fetch, time, widget } = rig([{ status: 'failed' }, MEASURING, OK]);
    widget.isShown = true;
    await flushPromises();
    await time.advance(14_000);
    expect(fetch).toHaveBeenCalledTimes(1);

    await time.advance(1000);
    await flushPromises();
    expect(shownSearch(DEADLY_SEARCH).notes).toEqual([
      'Fixed list until your build is measured, 1 of 19',
    ]);
    await time.advance(3000);
    await flushPromises();
    expect(shownSearch(DEADLY_SEARCH).text).toBe(BUILDS);
    await time.advance(60_000);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("tells main the hotkey's new text, and nothing when the entry has no hotkey", async () => {
    const withKey = rig([OK], 'F5');
    withKey.widget.isShown = true;
    await flushPromises();
    expect(withKey.onHotkeyText).toHaveBeenCalledTimes(1);
    expect(shownSearch({ ...DEADLY_SEARCH }).text).toBe(BUILDS);
    withKey.wrapper.unmount();

    const without = rig([{ status: 'no-build' }]);
    without.widget.isShown = true;
    await flushPromises();
    expect(without.onHotkeyText).not.toHaveBeenCalled();
  });

  it('goes back to the fixed list when the build is gone or the daemon does not answer', async () => {
    const { widget } = rig([OK, 502]);
    widget.isShown = true;
    await flushPromises();
    expect(shownSearch(DEADLY_SEARCH).text).toBe(BUILDS);

    widget.isShown = false;
    await flushPromises();
    widget.isShown = true;
    await flushPromises();
    expect(shownSearch(DEADLY_SEARCH)).toEqual({
      ...DEADLY_SEARCH,
      notes: ['Fixed list. Your build could not be measured.'],
    });
  });
});
