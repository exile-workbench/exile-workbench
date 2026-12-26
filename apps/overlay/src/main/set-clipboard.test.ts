// @layer unit. S6 R13: the user action set-clipboard writes its text through main's clipboard; fake event pipe and clipboard, no window, so no focus.
import { describe, expect, it } from 'vitest';
import { attachSetClipboard } from './set-clipboard.ts';

/** A fake APT event pipe that the test drives, and a fake system clipboard that records each write. */
const fakeMain = () => {
  const handlers = new Map<string, ((payload: unknown) => void)[]>();
  const written: string[] = [];
  attachSetClipboard(
    {
      onEventAnyClient: (name, cb) => {
        handlers.set(name, [...(handlers.get(name) ?? []), cb]);
      },
    },
    { writeText: (text) => written.push(text) },
  );
  const emit = (name: string, payload: unknown): void => {
    for (const cb of handlers.get(name) ?? []) {
      cb(payload);
    }
  };
  return { emit, written };
};

describe('set-clipboard', () => {
  it('the user action writes text to the system clipboard while the overlay lacks focus', () => {
    const main = fakeMain();
    main.emit('CLIENT->MAIN::user-action', { action: 'set-clipboard', text: '12.5 exalted' });
    expect(main.written).toEqual(['12.5 exalted']);
  });

  it('other user actions and a payload without a string text write nothing', () => {
    const main = fakeMain();
    main.emit('CLIENT->MAIN::user-action', { action: 'stash-search', text: 'ring' });
    main.emit('CLIENT->MAIN::user-action', { action: 'set-clipboard', text: 12 });
    main.emit('CLIENT->MAIN::user-action', { action: 'set-clipboard' });
    main.emit('CLIENT->MAIN::user-action', null);
    main.emit('CLIENT->MAIN::user-action', 'set-clipboard');
    expect(main.written).toEqual([]);
  });
});
