// The e2e's Electron entry: a main that runs before APT main and keeps the host untouched. Windows stay hidden and
// unfocused, dialogs and notifications are recorded and never shown, no tray icon is made, no global shortcut is registered, uiohook
// sends no key, no window of the desktop is seen, main's clipboard lives in memory, and the overlay tracks a window title no real window has, so it never attaches to a running game.
// Every refused attempt is recorded. The scenario wrapper adds an injectable tasklist and console markers for an audit, a hidden capture, and a
// simulated game focus. Exports hostGuardLines (AC10's wrapper uses it too) and wrapperMain.
import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import { z } from 'zod';

export const CAPTURE_MARK = 'ew-e2e:capture:';
export const AUDIT_MARK = 'ew-e2e:audit';
export const GAME_FOCUS_MARK = 'ew-e2e:game-focus';
/** The stderr line main writes for each BrowserWindow it creates (a start refused the lock creates none). */
export const WINDOW_MARK = 'ew-e2e:window-created';
/** A click on the stub tray's menu item named after the mark (S24 AC20's switch); the tray itself is never shown. */
export const TRAY_CLICK_MARK = 'ew-e2e:tray-click:';
/** The game window's attach as electron-overlay-window reports it (presence's one source, S24 R18); no window is found. */
export const GAME_ATTACH_MARK = 'ew-e2e:game-attach';
/**
 * `<width>x<height>x<scale>` after it: the hidden window at that size in physical pixels, its page at that Windows scaling
 * (S39 R13). The zoom gives the page the devicePixelRatio and the CSS size a scaled display does.
 */
export const PAGE_SIZE_MARK = 'ew-e2e:page-size:';
/**
 * `<accelerator>` after it: the handler APT asked globalShortcut for runs, in process, no key pressed.
 * Its modifier is held in uiohook's events from 400 ms before and is not let go, as a slow finger's: APT hides the widgets
 * 275 ms after an Alt goes down.
 */
export const PRESS_MARK = 'ew-e2e:press:';
/** A screenshot's name: it becomes `<out>/<name>.png` and `<out>/<name>.json` (its pixel count). */
export const SHOT_NAME = /^[a-z0-9-]+$/u;
/** The corner mark a capture puts in the page to know its frame is a new one, in px. */
const CORNER_MARK_PX = 8;
/** The prefix of the window title the overlay tracks in place of the game's. */
export const E2E_TITLE_PREFIX = 'ew-e2e-';
// A game-sized page (APT makes it 800x600 until the game attaches), so the trade list fits a capture. Still hidden.
const PAGE_SIZE = { width: 1920, height: 1440 } as const;

/** What the guard saw: every window's state now, and every attempt it refused or recorded. */
export const AuditSchema = z.object({
  windows: z.array(z.object({ visible: z.boolean(), focused: z.boolean() })),
  focusedWindow: z.boolean(),
  violations: z.array(z.string()),
  notices: z.array(z.string()),
  /** Accelerators APT asked globalShortcut for: each refused. */
  shortcutsRefused: z.array(z.string()),
  /** Accelerators registered for real, read back from globalShortcut.isRegistered. */
  shortcutsLive: z.array(z.string()),
  /** uiohook keyTap / keyToggle calls: each refused, no key sent. */
  keysRefused: z.array(z.string()),
  /** The Ctrl+wheels of GAME_FOCUS_MARK main has handled: what it did about one is in the record by then. */
  wheels: z.number(),
  /** The titles the overlay was told to track. */
  attachTitles: z.array(z.string()),
  tasklistStubbed: z.number(),
  /** How often the overlay read the open windows: each read passed the guard's user32.dll. */
  windowReads: z.number(),
  /** The trays APT made, each through the stub: whether its icon loaded, its tooltip and its menu labels ('-' a separator). */
  trays: z.array(
    z.object({ imageEmpty: z.boolean(), tooltip: z.string(), menu: z.array(z.string()) }),
  ),
  /** Calls on a real Electron Tray, counted on its own prototype (outside the hook): a real tray icon if above 0. */
  realTrayCalls: z.number(),
  /** shell.openExternal / openPath calls: each recorded, nothing opened. */
  externalOpened: z.array(z.string()),
  /**
   * The texts main wrote through `require('electron').clipboard`, oldest first: they go to an in-memory board. A call that
   * reaches the real clipboard object, and a page's clipboard permission in the default session, are refused and fail the
   * run (assertHostClipboardUntouched); a page in another session is not guarded here.
   */
  clipboardWrites: z.array(z.string()),
  /** How often main read that board's text. */
  clipboardReads: z.number(),
});
export type Audit = z.infer<typeof AuditSchema>;

/** The stderr line, followed by the method's name, of each call that reached Electron's real clipboard: refused. */
export const REAL_CLIPBOARD_MARK = 'ew-e2e:real-clipboard:';

/** The real-clipboard calls and permissions a run's stderr names, in order: a mark only counts at a line's start. */
export const realClipboardCalls = (stderr: string): readonly string[] =>
  stderr
    .split(/\r?\n/u)
    .filter((line) => line.startsWith(REAL_CLIPBOARD_MARK))
    .map((line) => line.slice(REAL_CLIPBOARD_MARK.length));

/**
 * Throws when the run's stderr names a call on the real clipboard: the user's clipboard is never a test's (21.12.2026).
 * The harness calls it as a run ends, so every e2e file that starts the overlay fails on it by name.
 */
export const assertHostClipboardUntouched = (stderr: string): void => {
  const calls = realClipboardCalls(stderr);
  if (calls.length > 0) {
    throw new Error(
      `the overlay reached the real system clipboard (${calls.join(', ')}): main must get hostGuardLines' in-memory clipboard`,
    );
  }
};

/** The capture's pixel count, written beside its PNG. */
export const ShotStatsSchema = z.object({ pixels: z.number(), drawn: z.number() });

// S24 R19, R21: a hidden overlay sees no window of the desktop (the user may be playing), so neither its start
// nor its auto-switch follows his game, and a start that names no game runs poe2. The overlay reads the windows through
// koffi's user32.dll: this one answers every call with nothing and counts the reads. A host scenario (hostChoice) skips them.
// In both, the calls about the clipboard (S6 R55) answer for the in-memory one, the one main reads.
const CLIPBOARD_CALLS_LINE =
  "  const clipboardCalls = { GetClipboardSequenceNumber: () => g.clipboardCount, IsClipboardFormatAvailable: () => (board.text === '' ? 0 : 1) };";
const NO_WINDOWS_LINES = [
  "  if (!process.argv.some((a) => a.startsWith('--game='))) { process.argv.push('--game=poe2'); }",
  "  const koffi = fromApt('koffi'); const loadLibrary = koffi.load;",
  '  koffi.load = (name, ...rest) => (/user32/i.test(name)',
  "    ? { func: (_convention, call) => (call === 'EnumWindows' ? () => { g.windowReads += 1; return 1; } : (clipboardCalls[call] ?? (() => 0))) }",
  '    : loadLibrary(name, ...rest));',
] as const;

// Review S3: a host scenario reads the real windows, but only Chromium's (the hidden fake games are Electron's):
// The user's running game is none.
const CHROMIUM_WINDOWS_LINES = [
  "  const koffi = fromApt('koffi'); const loadLibrary = koffi.load;",
  '  koffi.load = (name, ...rest) => {',
  '    const lib = loadLibrary(name, ...rest);',
  '    if (!/user32/i.test(name)) { return lib; }',
  "    const classOf = lib.func('__stdcall', 'GetClassNameW', 'int', ['void *', 'void *', 'int']);",
  '    const text = Buffer.alloc(512);',
  "    const isChromium = (window) => text.toString('utf16le', 0, classOf(window, text, 256) * 2).startsWith('Chrome_WidgetWin_');",
  '    return { func: (convention, call, ...types) => { if (call in clipboardCalls) { return clipboardCalls[call]; }',
  '      const real = lib.func(convention, call, ...types);',
  "      return call === 'EnumWindows' ? (visit, param) => { g.windowReads += 1; return real((window, p) => (isChromium(window) ? visit(window, p) : 1), param); } : real;",
  '    } };',
  '  };',
] as const;

// A fresh home's first start raises a desktop notification (23.12.2026: a run's reached the user's desktop, and Electron
// registers the running exe for a click on it). The real class refuses too: a violation fails the run.
const NOTIFICATION_LINES = [
  "  class StubNotification extends require('node:events').EventEmitter {",
  '    static isSupported () { return true; }',
  "    constructor (options) { super(); this.text = [options?.title, options?.body].filter(Boolean).join(': '); }",
  '    show () { g.notices.push(this.text); }',
  '    close () {}',
  '  }',
  "  electron.Notification.prototype.show = () => { g.violations.push('Notification.show refused'); };",
] as const;

// The user's clipboard is never a test's (21.12.2026): the same view hands main an in-memory clipboard (the panel's
// auto-copy, APT's copy-item read and restore). Every method of the real one refuses and names itself on stderr, and
// the harness fails the run on that line (assertHostClipboardUntouched), so a path around the view writes nothing.
const CLIPBOARD_LINES = [
  "  const board = { text: '' };",
  "  const fakeClipboard = { readText: () => { g.clipboardReads += 1; return board.text; }, writeText: (text) => { board.text = String(text); g.clipboardCount += 1; g.clipboardWrites.push(board.text); }, clear: () => { board.text = ''; g.clipboardCount += 1; } };",
  '  const realClipboard = electron.clipboard;',
  "  for (const name of new Set([...Object.getOwnPropertyNames(realClipboard), ...Object.keys(fakeClipboard), 'write', 'readHTML', 'writeHTML', 'readImage', 'writeImage', 'readRTF', 'writeRTF', 'readBookmark', 'writeBookmark', 'readBuffer', 'writeBuffer', 'readFindText', 'writeFindText', 'availableFormats', 'has', 'read'])) {",
  "    if (typeof realClipboard[name] !== 'function') { continue; }",
  `    realClipboard[name] = () => { process.stderr.write(${JSON.stringify(REAL_CLIPBOARD_MARK)} + name + '\\n'); };`,
  `    if (!String(realClipboard[name]).includes(${JSON.stringify(REAL_CLIPBOARD_MARK)})) { process.stderr.write(${JSON.stringify(REAL_CLIPBOARD_MARK)} + name + ' could not be refused\\n'); }`,
  '  }',
  // A page's navigator.clipboard (PriceBlock.vue's click on an amount) asks the session: its clipboard permissions are
  // refused and named. Only the default session: EW's own windows lock their partitions with their own handlers, and
  // every other permission keeps Electron's default answer (granted) there.
  "  const clipboardPermission = (permission) => permission === 'clipboard-read' || permission === 'clipboard-sanitized-write';",
  `  const refusePermission = (permission) => { process.stderr.write(${JSON.stringify(REAL_CLIPBOARD_MARK)} + permission + '\\n'); return false; };`,
  '  app.whenReady().then(() => { const ses = electron.session.defaultSession;',
  '    ses.setPermissionCheckHandler((_page, permission) => (clipboardPermission(permission) ? refusePermission(permission) : true));',
  '    ses.setPermissionRequestHandler((_page, permission, done) => { done(clipboardPermission(permission) ? refusePermission(permission) : true); });',
  '  });',
] as const;

/**
 * The guard, as main.cjs lines run before APT main: it needs only `require`. APT main's native modules are reached
 * through APT main's own resolution, so the guard patches the same module instances APT main loads.
 */
export const hostGuardLines = (
  mainJs: string,
  opts: { readonly hostChoice?: boolean } = {},
): readonly string[] => [
  '{',
  "  const { app, BrowserWindow, dialog, globalShortcut } = require('electron');",
  `  const fromApt = (name) => require(require.resolve(name, { paths: [${JSON.stringify(dirname(mainJs))}] }));`,
  '  const g = { violations: [], notices: [], shortcutsRefused: [], keysRefused: [], wheels: 0, attachTitles: [], tasklistStubbed: 0, windowReads: 0, trays: [], externalOpened: [], realTrayCalls: 0, clipboardWrites: [], clipboardReads: 0, clipboardCount: 1, handlers: {} };',
  '  globalThis.__ewGuard = g;',
  CLIPBOARD_CALLS_LINE,
  ...(opts.hostChoice === true ? CHROMIUM_WINDOWS_LINES : NO_WINDOWS_LINES),
  // APT's AppTray makes a tray icon at ready. Electron's export is not redefinable, so every later require('electron')
  // (APT main's included) gets a view whose Tray is a stub: it records the icon, tooltip and menu, the taskbar gets none.
  "  const electron = require('electron');",
  "  class StubTray extends require('node:events').EventEmitter {",
  "    constructor (image) { super(); this.rec = { imageEmpty: image.isEmpty(), tooltip: '', menu: [] }; g.trays.push(this.rec); }",
  '    setToolTip (text) { this.rec.tooltip = String(text); }',
  "    setContextMenu (menu) { this.rec.menu = menu.items.map((i) => (i.type === 'separator' ? '-' : String(i.label))); g.trayItems = menu.items; }",
  '    setImage () {}',
  '    destroy () {}',
  '  }',
  // The check the hook cannot fake: a real Tray that got past it calls its own prototype, counted here.
  "  for (const name of ['setToolTip', 'setContextMenu']) {",
  '    const real = electron.Tray.prototype[name];',
  '    electron.Tray.prototype[name] = function (...args) { g.realTrayCalls += 1; return real.apply(this, args); };',
  '  }',
  ...NOTIFICATION_LINES,
  ...CLIPBOARD_LINES,
  "  const stubbed = new Proxy(electron, { get: (target, key) => (key === 'Tray' ? StubTray : key === 'Notification' ? StubNotification : key === 'clipboard' ? fakeClipboard : Reflect.get(target, key)) });",
  "  const Module = require('node:module');",
  '  const load = Module._load;',
  "  Module._load = function (request, ...rest) { const loaded = load.call(this, request, ...rest); return request === 'electron' || request === 'electron/main' ? stubbed : loaded; };",
  // The tray menu's browser and folder items: nothing opens on the host.
  '  electron.shell.openExternal = async (url) => { g.externalOpened.push(String(url)); };',
  "  electron.shell.openPath = async (folder) => { g.externalOpened.push(String(folder)); return ''; };",
  '  globalThis.__ewFromApt = fromApt;',
  "  for (const name of ['show', 'showInactive', 'focus', 'moveTop', 'maximize', 'setFullScreen', 'setKiosk', 'restore']) {",
  '    BrowserWindow.prototype[name] = function () { g.violations.push(`BrowserWindow.${name} refused`); };',
  '  }',
  "  app.focus = () => { g.violations.push('app.focus refused'); };",
  "  app.on('browser-window-created', (_, win) => {",
  "    win.on('show', () => { g.violations.push('window show event'); win.hide(); });",
  "    win.on('focus', () => { g.violations.push('window focus event'); });",
  '  });',
  // A window made visible by a native path is hidden at once and recorded.
  "  setInterval(() => { for (const w of BrowserWindow.getAllWindows()) { if (w.isVisible()) { g.violations.push('a window was visible'); w.hide(); } } }, 100).unref();",
  "  const noticeOf = (args) => { const o = args.find((a) => a && typeof a === 'object' && 'message' in a); return o ? o.message : String(args[0]); };",
  '  dialog.showMessageBox = async (...args) => { g.notices.push(noticeOf(args)); return { response: 0, checkboxChecked: false }; };',
  '  dialog.showMessageBoxSync = (...args) => { g.notices.push(noticeOf(args)); return 0; };',
  '  dialog.showErrorBox = (title, content) => { g.notices.push(`${title}: ${content}`); };',
  // APT registers its hotkeys when the game window gains focus (Shortcuts.ts): none may reach the host.
  '  globalShortcut.register = (accelerator, handler) => { g.shortcutsRefused.push(String(accelerator)); g.handlers[accelerator] = handler; return false; };',
  '  globalShortcut.registerAll = (accelerators) => { g.shortcutsRefused.push(...accelerators.map(String)); };',
  // uiohook presses keys for copy and Ctrl+wheel stash scroll: none may reach the foreground window.
  "  const hook = fromApt('uiohook-napi').uIOhook;",
  '  hook.keyTap = (key, modifiers) => { g.keysRefused.push(`tap ${String(key)} ${JSON.stringify(modifiers ?? [])}`); };',
  '  hook.keyToggle = (key, toggle, modifiers) => { g.keysRefused.push(`toggle ${String(key)} ${String(toggle)} ${JSON.stringify(modifiers ?? [])}`); };',
  // The user's own keys and clicks are none of a run's: a click of theirs would take the screen labels off.
  '  hook.start = () => undefined;',
  // The overlay tracks a title no real window has, never the game's (GameWindow.ts attachByTitle).
  "  const overlay = fromApt('electron-overlay-window').OverlayController;",
  `  const title = ${JSON.stringify(E2E_TITLE_PREFIX + randomUUID())};`,
  '  const attachByTitle = overlay.attachByTitle.bind(overlay);',
  '  overlay.attachByTitle = (win, asked, opts) => { g.attachTitles.push(title); return attachByTitle(win, title, opts); };',
  '}',
];

/** A script that runs the waits of exactly `ms` in 50 ms, for main or a page; every other wait stays as it is. */
export const hurried = (timer: 'setTimeout' | 'setInterval', ms: number): string =>
  `{ const real = globalThis.${timer}; globalThis.${timer} = (run, wait, ...rest) => real(run, wait === ${String(ms)} ? 50 : wait, ...rest); }`;

export type WrapperOptions = {
  readonly roaming: string;
  readonly auditFile: string;
  readonly shotDir: string;
  readonly mainJs: string;
  /** `tasklist /fo csv /nh` output the old-overlay check reads instead of the real list; null runs the real one. */
  readonly tasklist: string | null;
  /** A host scenario: the start's game choice runs on the real Chromium windows and the start's own flag (S24 AC20). */
  readonly hostChoice?: boolean;
  /** Runs before APT main (hurried). */
  readonly mainScript?: string;
};

// old-overlay.ts runs the absolute tasklist.exe through child_process.execFile: that one call gets the injected list.
const tasklistLines = (tasklist: string | null): readonly string[] =>
  tasklist === null
    ? []
    : [
        "const cp = require('node:child_process');",
        'const execFile = cp.execFile;',
        `cp.execFile = function (file, args, options, done) { if (String(file).toLowerCase() === 'c:\\\\windows\\\\system32\\\\tasklist.exe' && typeof done === 'function') { globalThis.__ewGuard.tasklistStubbed += 1; setImmediate(() => done(null, ${JSON.stringify(tasklist)}, '')); return { pid: 0 }; } return execFile.apply(this, arguments); };`,
      ];

const auditLines = (): readonly string[] => [
  'const audit = () => {',
  '  const g = globalThis.__ewGuard;',
  '  return {',
  '    windows: BrowserWindow.getAllWindows().map((w) => ({ visible: w.isVisible(), focused: w.isFocused() })),',
  '    focusedWindow: BrowserWindow.getFocusedWindow() !== null,',
  '    violations: g.violations, notices: g.notices, shortcutsRefused: g.shortcutsRefused,',
  '    shortcutsLive: g.shortcutsRefused.filter((a) => globalShortcut.isRegistered(a)),',
  '    keysRefused: g.keysRefused, wheels: g.wheels, attachTitles: g.attachTitles, tasklistStubbed: g.tasklistStubbed, windowReads: g.windowReads,',
  '    trays: g.trays, realTrayCalls: g.realTrayCalls, externalOpened: g.externalOpened, clipboardWrites: g.clipboardWrites, clipboardReads: g.clipboardReads,',
  '  };',
  '};',
  // The game window's focus as electron-overlay-window reports it, then a Ctrl+wheel over the game: APT's real paths
  // to globalShortcut and uiohook's key presses, in process.
  "const simulateGameFocus = () => { globalThis.__ewFromApt('electron-overlay-window').OverlayController.events.emit('focus'); setTimeout(() => { globalThis.__ewFromApt('uiohook-napi').uIOhook.emit('wheel', { ctrlKey: true, rotation: 1, x: 5, y: 5 }); globalThis.__ewGuard.wheels += 1; }, 200); };",
];

// Two keys held together, as uiohook tells of them, and APT's handler of the shortcut.
const PRESS_LINES = [
  'const pressHeld = (accelerator) => {',
  "  const { uIOhook, UiohookKey } = globalThis.__ewFromApt('uiohook-napi');",
  "  const [held, key] = accelerator.split('+');",
  "  const down = (name) => uIOhook.emit('keydown', { keycode: UiohookKey[name], altKey: held === 'Alt', ctrlKey: held === 'Ctrl', shiftKey: false });",
  '  down(held);',
  '  setTimeout(() => { down(key); globalThis.__ewGuard.handlers[accelerator](); }, 400);',
  '};',
] as const;

// The overlay window stays hidden without the game window, so CDP gets no frame: main captures it hidden, and counts the
// pixels that differ from the top-left one, so a blank frame is told from a drawn one.
const captureLines = (opts: WrapperOptions): readonly string[] => [
  // The hidden page paints only when asked, and a capture before that paint returns an older frame (a fixed
  // 500 ms wait gave the widget without its price on a busy machine). So the page gets a corner mark, a new colour per
  // capture: a frame that shows it was painted after the capture was asked. The mark is blanked out of the result.
  `const MARK_PX = ${String(CORNER_MARK_PX)};`,
  "const MARKS = [{ css: '#f00', channel: 2 }, { css: '#0f0', channel: 1 }, { css: '#00f', channel: 0 }];",
  // The screen's colour profile shifts the mark (#0f0 reads 75,251,129), so its channel only has to lead the other two.
  'const shows = (bitmap, mark) => { const at = bitmap.length - 4; return at >= 0 && [0, 1, 2].every((c) => c === mark.channel || bitmap[at + mark.channel] - bitmap[at + c] > 60); };',
  'const unmark = "document.getElementById(\'ew-e2e-mark\')?.remove()";',
  'let shots = 0;',
  'const capture = async (page, name) => {',
  '  const mark = MARKS[shots % MARKS.length]; shots += 1;',
  "  await page.executeJavaScript(unmark + `; { const m = document.createElement('div'); m.id = 'ew-e2e-mark'; m.style.cssText = 'position:fixed;right:0;bottom:0;width:${MARK_PX}px;height:${MARK_PX}px;z-index:2147483647;background:${mark.css}'; document.documentElement.append(m); }`);",
  '  let image; let bitmap;',
  '  do {',
  '    page.invalidate();',
  '    await new Promise((resolve) => setTimeout(resolve, 10));',
  '    image = await page.capturePage(undefined, { stayHidden: true }); bitmap = image.toBitmap();',
  '  } while (!shows(bitmap, mark));',
  '  const { width, height } = image.getSize();',
  '  const blank = Math.ceil(MARK_PX * page.getZoomFactor());',
  '  for (let y = height - blank; y < height; y += 1) { for (let x = width - blank; x < width; x += 1) { bitmap.copy(bitmap, (y * width + x) * 4, 0, 4); } }',
  '  const pixels = bitmap.length / 4; let drawn = 0;',
  '  for (let i = 0; i < bitmap.length; i += 4) { if (bitmap.readUInt32LE(i) !== bitmap.readUInt32LE(0)) drawn += 1; }',
  '  await page.executeJavaScript(unmark);',
  `  fs.writeFileSync(path.join(${JSON.stringify(opts.shotDir)}, name + '.png'), nativeImage.createFromBitmap(bitmap, { width, height }).toPNG());`,
  `  fs.writeFileSync(path.join(${JSON.stringify(opts.shotDir)}, name + '.json'), JSON.stringify({ pixels, drawn }));`,
  '};',
];

const markerLines = (opts: WrapperOptions): readonly string[] => [
  "app.on('browser-window-created', (_, win) => {",
  `  process.stderr.write(${JSON.stringify(WINDOW_MARK + '\n')});`,
  `  win.setSize(${String(PAGE_SIZE.width)}, ${String(PAGE_SIZE.height)});`,
  '});',
  "app.on('web-contents-created', (_, page) => {",
  "  page.on('console-message', (event, ...rest) => {",
  '    const text = String(event.message ?? rest[1]);',
  `    if (text === ${JSON.stringify(AUDIT_MARK)}) { fs.writeFileSync(${JSON.stringify(opts.auditFile)}, JSON.stringify(audit())); return; }`,
  `    if (text === ${JSON.stringify(GAME_FOCUS_MARK)}) { simulateGameFocus(); return; }`,
  `    if (text.startsWith(${JSON.stringify(PRESS_MARK)})) { pressHeld(text.slice(${String(PRESS_MARK.length)})); return; }`,
  `    if (text === ${JSON.stringify(GAME_ATTACH_MARK)}) { globalThis.__ewFromApt('electron-overlay-window').OverlayController.events.emit('attach', { hasAccess: true, isFullscreen: false, x: 0, y: 0, width: 800, height: 600 }); return; }`,
  `    if (text.startsWith(${JSON.stringify(PAGE_SIZE_MARK)})) { const [w, h, scale] = text.slice(${String(PAGE_SIZE_MARK.length)}).split('x').map(Number); const dip = electron.screen.getPrimaryDisplay().scaleFactor; BrowserWindow.fromWebContents(page).setContentSize(Math.round(w / dip), Math.round(h / dip)); page.setZoomFactor(scale / dip); return; }`,
  `    if (text.startsWith(${JSON.stringify(TRAY_CLICK_MARK)})) { const item = (globalThis.__ewGuard.trayItems ?? []).find((i) => i.label === text.slice(${String(TRAY_CLICK_MARK.length)})); if (item) item.click(); return; }`,
  `    if (!text.startsWith(${JSON.stringify(CAPTURE_MARK)})) return;`,
  `    const name = text.slice(${String(CAPTURE_MARK.length)});`,
  `    if (${SHOT_NAME.toString()}.test(name)) capture(page, name).catch((e) => { console.error('e2e capture:', e && e.stack); });`,
  '  });',
  '});',
];

/** The scenario wrapper's main.cjs text. */
export const wrapperMain = (opts: WrapperOptions): string =>
  [
    "const electron = require('electron');",
    'const { app, BrowserWindow, globalShortcut, nativeImage } = electron;',
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    // A crash ends the run with its stack instead of Electron's modal error box.
    "process.on('uncaughtException', (e) => { console.error('e2e uncaught:', e && e.stack); app.exit(3); });",
    `app.setPath('appData', ${JSON.stringify(opts.roaming)});`,
    // APT main loads a dev server's page when this is set (OverlayWindow.ts), never the built one under test.
    'delete process.env.VITE_DEV_SERVER_URL;',
    ...hostGuardLines(opts.mainJs, { hostChoice: opts.hostChoice === true }),
    ...tasklistLines(opts.tasklist),
    ...auditLines(),
    ...captureLines(opts),
    ...PRESS_LINES,
    opts.mainScript ?? '',
    ...markerLines(opts),
    `require(${JSON.stringify(opts.mainJs)});`,
    '',
  ].join('\n');
