// @layer unit. S14 R22: a step Back returns to the entry's scroll position once the page is tall enough again, a new entry starts at the top, and the user's own scroll ends the wait.
import { describe, expect, it } from 'vitest';
import { createScrollMemory, type ScrollMemory } from './scroll-memory.ts';

// A page of a settable height in a 100 px window; scrolling it tells the memory, as the browser's event does.
const fakePage = () => {
  const saved = new Map<string, string>();
  const state = { entry: 'a', top: 0, height: 1000 };
  const memory: ScrollMemory = createScrollMemory({
    entry: () => state.entry,
    top: () => state.top,
    maxTop: () => state.height - 100,
    scrollTo: (top) => {
      state.top = top;
      memory.scrolled();
    },
    storage: {
      getItem: (key) => saved.get(key) ?? null,
      setItem: (key, value) => {
        saved.set(key, value);
      },
    },
  });
  const scroll = (top: number): void => {
    state.top = top;
    memory.scrolled();
  };
  const go = (entry: string, height: number): void => {
    state.entry = entry;
    memory.moved();
    state.height = height;
    // The browser clamps the position when the next screen is shorter.
    scroll(Math.min(state.top, height - 100));
    memory.settle();
  };
  return { state, memory, scroll, go };
};

describe('scroll memory', () => {
  it('a new entry opens at the top, and Back waits for the data before it returns', () => {
    const { state, memory, scroll, go } = fakePage();
    scroll(600);
    go('b', 2000);
    expect(state.top).toBe(0);
    scroll(300);

    go('a', 150);
    expect(state.top).toBe(50);
    state.height = 1000;
    memory.settle();
    expect(state.top).toBe(600);

    go('b', 2000);
    expect(state.top).toBe(300);
  });

  it('a scroll of the user during the wait stands', () => {
    const { state, memory, scroll, go } = fakePage();
    scroll(600);
    go('b', 2000);
    go('a', 300);
    memory.release();
    scroll(120);
    state.height = 1000;
    memory.settle();
    expect(state.top).toBe(120);
  });
});
