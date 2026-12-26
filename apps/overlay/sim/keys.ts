// Real key presses through the OS (uiohook-napi's SendInput), the isolated desktop only: the guard runs before the addon loads.
import { assertIsolated, type Env } from './isolation.ts';

/** Holds every key but the last, taps the last; returns the release of the held keys. */
export const pressHotkey = async (keys: readonly string[], env: Env): Promise<() => void> => {
  assertIsolated(env);
  const { uIOhook, UiohookKey } = await import('uiohook-napi');
  const table: Readonly<Record<string, number>> = UiohookKey;
  const code = (name: string): number => {
    const value = table[name];
    if (value === undefined) {
      throw new Error(`no uiohook key ${name}`);
    }
    return value;
  };
  const held = keys.slice(0, -1).map(code);
  const tap = code(keys.at(-1) ?? '');
  for (const key of held) {
    uIOhook.keyToggle(key, 'down');
  }
  uIOhook.keyTap(tap);
  return () => {
    for (const key of [...held].reverse()) {
      uIOhook.keyToggle(key, 'up');
    }
  };
};
