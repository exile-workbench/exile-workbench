// @layer unit. S6 R35, AC36: a double click opens one tab, another link or a later click opens its own.
import { describe, expect, it } from 'vitest';
import { createOpenOnce } from './open-once.ts';

describe('open once', () => {
  it('opens a link once for two clicks within a second, again after it, and another link at once', () => {
    const opened: string[] = [];
    const clock = { ms: 5000 };
    const open = createOpenOnce({
      open: (link) => {
        opened.push(link);
      },
      nowMs: () => clock.ms,
    });

    open('a');
    clock.ms += 250;
    open('a');
    expect(opened).toEqual(['a']);
    open('b');
    expect(opened).toEqual(['a', 'b']);
    clock.ms += 1000;
    open('b');
    expect(opened).toEqual(['a', 'b', 'b']);
  });
});
