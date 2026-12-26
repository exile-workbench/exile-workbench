// The user action `set-clipboard { text }` (S6 R13, patch apt/0004): main writes `text` to the system clipboard. Electron's main-process clipboard needs no focused window, so the panel's auto-copy works while the overlay lacks focus, where the renderer's `navigator.clipboard` is refused.
import electron from 'electron';

const USER_ACTION = 'CLIENT->MAIN::user-action';

/** APT main's event pipe, the part this action uses. The payload arrives as the renderer sent it, unchecked. */
type UserActionBus = {
  readonly onEventAnyClient: (name: typeof USER_ACTION, cb: (payload: unknown) => void) => unknown;
};

/** Electron's clipboard, the part this action uses. A test passes a fake. */
type SystemClipboard = { readonly writeText: (text: string) => void };

const textOf = (payload: unknown): string | null => {
  if (
    typeof payload !== 'object' ||
    payload === null ||
    !('action' in payload) ||
    !('text' in payload)
  ) {
    return null;
  }
  return payload.action === 'set-clipboard' && typeof payload.text === 'string'
    ? payload.text
    : null;
};

/**
 * Registers the action on APT's pipe. Other user actions, and a payload without a string `text`, are left alone. While a
 * price press reads the clipboard `held` keeps the text and answers true: written now it would hide the newer copy; the
 * reader writes it when the press brings no copy (S6 R47).
 */
export const attachSetClipboard = (
  bus: UserActionBus,
  clipboard: SystemClipboard = electron.clipboard,
  held: (text: string) => boolean = () => false,
): void => {
  bus.onEventAnyClient(USER_ACTION, (payload) => {
    const text = textOf(payload);
    if (text !== null && !held(text)) {
      clipboard.writeText(text);
    }
  });
};
