// Test kit of the mount tests: the window no test opens. Test code only. Exports NoWindow.
import type { LauncherWindow } from './configure-window.ts';

const unread = (): never => {
  throw new Error('a window no test opens was used');
};

/** A window no test opens: every member throws when used. */
export class NoWindow implements LauncherWindow {
  readonly loadURL = unread;
  readonly show = unread;
  readonly focus = unread;
  readonly hide = unread;
  readonly destroy = unread;
  readonly isDestroyed = unread;
  readonly once = unread;
  readonly on = unread;
  readonly webContents = { on: unread, setWindowOpenHandler: unread, executeJavaScript: unread };
}
