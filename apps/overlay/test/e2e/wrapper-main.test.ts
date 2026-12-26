// @layer module. The e2e's host clipboard check: a run whose stderr names a call on the real clipboard fails, naming it; and the guard that keeps a run's notifications and message boxes off the desktop and the desktop's windows out of the run, on a fake Electron in a node child.
import { once } from 'node:events';
import { loadScaledMs, spawnTracked } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import {
  assertHostClipboardUntouched,
  hostGuardLines,
  REAL_CLIPBOARD_MARK,
  realClipboardCalls,
} from './wrapper-main.ts';

describe('assertHostClipboardUntouched', () => {
  it('a stderr line of the real-clipboard mark throws with the method it names', () => {
    const stderr = `DevTools listening on ws://127.0.0.1:1/x\r\n${REAL_CLIPBOARD_MARK}writeText\n`;

    expect(REAL_CLIPBOARD_MARK).toBe('ew-e2e:real-clipboard:');
    expect(() => {
      assertHostClipboardUntouched(stderr);
    }).toThrow('the overlay reached the real system clipboard (writeText)');
  });

  it('a stderr with no mark line names no call, a mark inside another line included', () => {
    const stderr = `DevTools listening on ws://127.0.0.1:1/x\ne2e: saw ${REAL_CLIPBOARD_MARK}writeText quoted\n`;

    expect(realClipboardCalls(stderr)).toEqual([]);
    expect(realClipboardCalls(`${REAL_CLIPBOARD_MARK}clipboard-sanitized-write\n`)).toEqual([
      'clipboard-sanitized-write',
    ]);
  });
});

const GUARD_MAX_MS = loadScaledMs(5000);

// A fake Electron whose notification and message box say on `shown` that they reached the desktop.
const FAKE_ELECTRON = `const shown = [];
class Plain { setToolTip () {} setContextMenu () {} }
class RealNotification { static isSupported () { return true; } show () { shown.push('notification'); } }
const classes = { game: 'POEWindowClass', electron: 'Chrome_WidgetWin_1' };
const user32 = {
  EnumWindows: (visit) => { for (const window of Object.keys(classes)) { visit(window, 0); } return 1; },
  GetClassNameW: (window, text) => text.write(classes[window], 'utf16le') / 2,
};
const fakes = {
  electron: {
    app: { on () {}, whenReady: () => new Promise(() => {}) }, BrowserWindow: class {}, Tray: Plain, Notification: RealNotification,
    dialog: { showMessageBox: () => { shown.push('message box'); } }, globalShortcut: {}, shell: {}, clipboard: {},
  },
  'uiohook-napi': { uIOhook: {} },
  koffi: { load: () => ({ func: (_convention, call) => user32[call] }) },
  'electron-overlay-window': { OverlayController: { attachByTitle () {} } },
};
const Module = require('node:module');
const load = Module._load;
Module._load = function (name, ...rest) { return fakes[name] ?? load.call(this, name, ...rest); };
const required = Object.assign((name) => Module._load(name), { resolve: (name) => name });
`;

/** What the desktop and the guard's record got from `line`, run after the guard with the `electron` APT main requires. */
const afterGuard = async (
  line: string,
  opts: { readonly hostChoice?: boolean } = {},
): Promise<string> => {
  const program = `${FAKE_ELECTRON}((require) => {\n${hostGuardLines('C:\\ew\\main.js', opts).join('\n')}\n})(required);
((electron, real) => { ${line} })(required('electron'), fakes.electron);
console.log(JSON.stringify({ shown, notices: __ewGuard.notices, violations: __ewGuard.violations }));`;
  const child = spawnTracked(process.execPath, ['-e', program], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const out: string[] = [];
  child.stdout?.on('data', (chunk: Buffer) => out.push(chunk.toString('utf8')));
  await once(child, 'close');
  return out.join('').trim();
};

const READ_WINDOWS =
  "required('koffi').load('user32.dll').func('__stdcall', 'EnumWindows', 'int', [])((window) => shown.push(window), 0);";

describe('hostGuardLines', () => {
  it.each([
    {
      what: 'a hidden overlay sees no window, the running game included',
      hostChoice: false,
      shown: [],
    },
    {
      what: 'a host scenario sees the fake games (Electron windows) and not the running game',
      hostChoice: true,
      shown: ['electron'],
    },
  ])(
    'the desktop windows: $what',
    async ({ hostChoice, shown }) => {
      expect(await afterGuard(READ_WINDOWS, { hostChoice })).toBe(
        JSON.stringify({ shown, notices: [], violations: [] }),
      );
    },
    GUARD_MAX_MS,
  );

  it.each([false, true])(
    "user32 tells the in-memory clipboard's changes and text, host scenario: %s",
    async (hostChoice) => {
      const line = `const user32 = required('koffi').load('user32.dll');
const count = user32.func('__stdcall', 'GetClipboardSequenceNumber', 'uint32', []);
const has = user32.func('__stdcall', 'IsClipboardFormatAvailable', 'int', ['uint32']);
shown.push(count(), has(13)); electron.clipboard.writeText('a'); electron.clipboard.writeText('a'); shown.push(count(), has(13));`;

      expect(await afterGuard(line, { hostChoice })).toBe(
        JSON.stringify({ shown: [1, 0, 3, 1], notices: [], violations: [] }),
      );
    },
    GUARD_MAX_MS,
  );

  it.each([
    {
      what: 'the notification a first start raises is recorded, as mount.ts raises it',
      line: "if (electron.Notification.isSupported()) { new electron.Notification({ title: 'Exile Workbench', body: 'To price items' }).show(); }",
      saw: { shown: [], notices: ['Exile Workbench: To price items'], violations: [] },
    },
    {
      what: 'a notification that got past the stub is refused and named a violation',
      line: "new real.Notification({ title: 'x' }).show();",
      saw: { shown: [], notices: [], violations: ['Notification.show refused'] },
    },
    {
      what: 'a message box is recorded',
      line: "electron.dialog.showMessageBox({ message: 'already running' });",
      saw: { shown: [], notices: ['already running'], violations: [] },
    },
  ])(
    'nothing reaches the desktop: $what',
    async ({ line, saw }) => {
      expect(await afterGuard(line)).toBe(JSON.stringify(saw));
    },
    GUARD_MAX_MS,
  );
});
