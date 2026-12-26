// @layer unit. S39 R1: the screen price key is told apart from the copy keys, is never registered over the player's own binding, and its row in the settings says so; the keys that copy are named as he set them.
import { describe, expect, it } from 'vitest';
import { QUICK_DEFAULTS } from './quick-config.ts';
import {
  copyKeysOf,
  isScreenAction,
  screenAction,
  screenKeyLabel,
  withoutTakenKey,
} from './screen-key.ts';

const OURS = screenAction(QUICK_DEFAULTS);
const CHAT = {
  shortcut: 'Alt + G',
  action: { type: 'paste-in-chat', text: '/hideout', send: true },
} as const;
const PRICE = {
  shortcut: 'Ctrl + D',
  action: { type: 'copy-item', target: 'price-check', focusOverlay: false },
} as const;

describe('the screen price key', () => {
  it('is Alt+G by default, and none when the player cleared it', () => {
    expect(OURS).toEqual({
      shortcut: 'Alt + G',
      action: { type: 'copy-item', target: 'price-check', ewScreen: true },
    });
    expect(isScreenAction(OURS?.action)).toBe(true);
    expect(isScreenAction(PRICE.action)).toBe(false);
    expect([null, '', undefined].map((screenPriceKey) => screenAction({ screenPriceKey }))).toEqual(
      [null, null, null],
    );
  });

  it("gives way to a binding the player already has, whichever comes first, and leaves every other action's alone", () => {
    expect(withoutTakenKey([PRICE, CHAT, OURS])).toEqual({
      shortcuts: [PRICE, CHAT],
      taken: 'Alt + G',
    });
    expect(withoutTakenKey([OURS, CHAT])).toEqual({ shortcuts: [CHAT], taken: 'Alt + G' });
    expect(withoutTakenKey([PRICE, OURS])).toEqual({ shortcuts: [PRICE, OURS], taken: null });
    expect(withoutTakenKey([CHAT, CHAT])).toEqual({ shortcuts: [CHAT, CHAT], taken: null });
  });

  it.each([
    ['a chat command', { commands: [{ text: '/hideout', hotkey: 'Alt + G' }] }],
    ['the price key, stored in two members', { widgets: [{ hotkeyHold: 'Alt', hotkey: 'G' }] }],
  ])('its row names the key as taken by %s', (_what, config) => {
    expect(screenKeyLabel({ ...config, own: QUICK_DEFAULTS }, QUICK_DEFAULTS)).toBe(
      "Price from the screen (off, Alt + G is another action's key)",
    );
  });

  it('the keys that copy are the quick key and the price key as he set them, a cleared one left out', () => {
    const price = { hotkeyHold: 'Shift', hotkey: 'F' };

    expect(copyKeysOf({ ...QUICK_DEFAULTS, ...price })).toEqual(['CapsLock', 'Shift + F']);
    expect(copyKeysOf({ suggestQuickKey: null, ...price })).toEqual(['Shift + F']);
    expect(copyKeysOf({ ...QUICK_DEFAULTS, hotkeyHold: 'Ctrl', hotkey: null })).toEqual([
      'CapsLock',
    ]);
    expect(copyKeysOf(null)).toEqual([]);
  });

  it('its row is its name while the key is free or cleared', () => {
    const config = { overlayKey: 'Shift + Space', widgets: [QUICK_DEFAULTS] };
    expect(screenKeyLabel(config, QUICK_DEFAULTS)).toBe('Price from the screen');
    expect(screenKeyLabel({ overlayKey: null }, { screenPriceKey: null })).toBe(
      'Price from the screen',
    );
  });
});
