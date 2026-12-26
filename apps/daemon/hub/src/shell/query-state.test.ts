// @layer unit. S14 R22: a screen's filter lives in the address: read with its default, written without it, and never written by a screen the page has left.
// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useQueryState } from './query-state.ts';

const LEVELS = ['info', 'warn', 'error'] as const;
type Level = (typeof LEVELS)[number];
const asLevel = (text: string): Level | null => LEVELS.find((level) => level === text) ?? null;
const asCount = (text: string): number | null => (/^\d+$/u.test(text) ? Number(text) : null);

// What a reload, a link or a step Back does: the address changes and the page hears popstate.
const go = (hash: string): void => {
  window.history.replaceState(null, '', hash);
  window.dispatchEvent(new PopStateEvent('popstate'));
};

beforeEach(() => {
  localStorage.clear();
  go('#/run/logs?game=poe1');
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('useQueryState', () => {
  it('reads the key from the address, and the default for an absent key or a text parse refuses', () => {
    go('#/run/logs?game=poe1&level=warn&n=50');
    const level = useQueryState('level', 'info', asLevel);
    const count = useQueryState('n', 100, asCount);
    expect([level.value, count.value]).toEqual(['warn', 50]);

    go('#/run/logs?game=poe1&level=loud&n=x');
    expect([level.value, count.value]).toEqual(['info', 100]);
    go('#/run/logs?game=poe1');
    expect([level.value, count.value]).toEqual(['info', 100]);
  });

  it('writes the value beside the other keys with no history entry, and a default leaves the address', () => {
    const push = vi.spyOn(window.history, 'pushState');
    const level = useQueryState('level', 'info', asLevel);
    const follow = useQueryState('follow', false, (text) => text === 'true');
    level.value = 'error';
    follow.value = true;
    expect(window.location.hash).toBe('#/run/logs?game=poe1&level=error&follow=true');
    expect([level.value, follow.value]).toEqual(['error', true]);

    level.value = 'info';
    expect(window.location.hash).toBe('#/run/logs?game=poe1&follow=true');
    expect(level.value).toBe('info');
    expect(push).not.toHaveBeenCalled();
  });

  it('a screen the page has left keeps its value and writes nothing to the next screen', () => {
    const level = useQueryState('level', 'info', asLevel);
    level.value = 'warn';
    expect(level.value).toBe('warn');
    go('#/run/jobs?game=poe1');
    expect(level.value).toBe('warn');
    level.value = 'error';
    expect(window.location.hash).toBe('#/run/jobs?game=poe1');

    go('#/run/logs?game=poe1&level=warn');
    expect(level.value).toBe('warn');
  });
});
