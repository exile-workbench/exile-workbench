// The fake PoE2 window of the overlay simulator: an Electron window titled as the game, answering Ctrl+C like the game
// (the item text onto the clipboard). It connects to the driver's loopback port: one JSON command per line in, one JSON
// event per line out (Electron's main process ends stdin at once, so stdio cannot carry commands).
// Config: env EW_SIM_GAME = {"title","itemText","bounds":{"x","y","width","height"},"hidden","port","userData"}.
/* eslint-disable no-restricted-syntax, no-restricted-properties, no-restricted-globals, no-undef, @typescript-eslint/no-require-imports -- a standalone Electron app entry outside the repo's module graph: CommonJS that runs at load, with Electron's node globals and no access to the repo's adapters */
'use strict';
const { app, BrowserWindow, clipboard, desktopCapturer, screen } = require('electron');
const { writeFileSync } = require('node:fs');
const { connect } = require('node:net');
const { createInterface } = require('node:readline');

const config = JSON.parse(process.env.EW_SIM_GAME ?? '{}');
let itemText = String(config.itemText ?? '');
app.setPath('userData', config.userData);

// Hidden (the host mode) never touches the system clipboard: the copy answer goes to a board in memory.
const memory = { text: '' };
const board =
  config.hidden === true
    ? {
        readText: () => memory.text,
        writeText: (text) => {
          memory.text = text;
        },
      }
    : clipboard;

const socket = connect(config.port, '127.0.0.1');
socket.setEncoding('utf8');
socket.on('error', () => app.exit(4));
socket.on('close', () => app.exit(0));

const emit = (event) => {
  socket.write(`${JSON.stringify(event)}\n`);
};

process.on('uncaughtException', (e) => {
  emit({ event: 'crash', error: String(e && e.stack) });
  app.exit(3);
});

const PAGE = `<!doctype html><html><head><title>${config.title}</title></head>
<body style="margin:0;background:#1b1712;color:#c8b68e;font:32px Georgia,serif;display:flex;align-items:center;justify-content:center;height:100vh">
<div>FAKE ${config.title} - overlay simulator</div></body></html>`;

/** Brings the window to the foreground: Windows refuses a plain focus() to a background process, a topmost flip passes. */
const focusWindow = async (win) => {
  win.show();
  win.setAlwaysOnTop(true);
  win.focus();
  win.setAlwaysOnTop(false);
  await new Promise((r) => setTimeout(r, 300));
  return win.isFocused();
};

/** The primary screen as drawn now, cropped to the window: the overlay sits on top of it, so it is in the picture. */
const shot = async (win, path) => {
  const display = screen.getPrimaryDisplay();
  const scale = display.scaleFactor;
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: display.size.width * scale, height: display.size.height * scale },
  });
  const source = sources.find((s) => s.display_id === String(display.id)) ?? sources[0];
  if (source === undefined) {
    throw new Error('no screen source');
  }
  const b = win.getBounds();
  const image = source.thumbnail.crop({
    x: Math.round((b.x - display.bounds.x) * scale),
    y: Math.round((b.y - display.bounds.y) * scale),
    width: Math.round(b.width * scale),
    height: Math.round(b.height * scale),
  });
  writeFileSync(path, image.toPNG());
  return image.getSize();
};

const handle = async (win, command) => {
  switch (command.cmd) {
    case 'self-copy':
      // Ctrl+C into this window's own page, never the desktop: the host-safe check of the copy answer.
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'C', modifiers: ['control'] });
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'C', modifiers: ['control'] });
      await new Promise((r) => setTimeout(r, 200));
      return {};
    case 'focus':
      if (config.hidden === true) {
        throw new Error('focus refused: the window runs hidden');
      }
      return { focused: await focusWindow(win) };
    case 'clip':
      return { text: board.readText() };
    case 'set-clip':
      board.writeText(String(command.text));
      return {};
    case 'set-item':
      itemText = String(command.text);
      return {};
    case 'shot':
      if (config.hidden === true) {
        throw new Error('screen capture refused: the window runs hidden');
      }
      return { size: await shot(win, String(command.path)) };
    case 'state':
      return { focused: win.isFocused(), bounds: win.getBounds(), title: win.getTitle() };
    default:
      throw new Error(`unknown command ${String(command.cmd)}`);
  }
};

app.on('ready', () => {
  const win = new BrowserWindow({
    ...config.bounds,
    title: config.title,
    // hidden: the host-safe mode, never shown and never focused (the isolation rule in ../README.md).
    show: config.hidden !== true,
    autoHideMenuBar: true,
    backgroundColor: '#1b1712',
  });
  win.on('page-title-updated', (e) => {
    e.preventDefault();
  });
  win.webContents.on('before-input-event', (_, input) => {
    if (input.type !== 'keyDown') {
      return;
    }
    emit({
      event: 'key',
      code: input.code,
      control: input.control,
      alt: input.alt,
      shift: input.shift,
    });
    if (input.control && input.code === 'KeyC') {
      board.writeText(itemText);
      emit({ event: 'copy', alt: input.alt });
    }
  });
  win.on('focus', () => emit({ event: 'focus' }));
  win.on('blur', () => emit({ event: 'blur' }));
  win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(PAGE)}`).then(
    () =>
      emit({ event: 'ready', pid: process.pid, bounds: win.getBounds(), title: win.getTitle() }),
    (error) => emit({ event: 'crash', error: String(error) }),
  );
  createInterface({ input: socket }).on('line', (line) => {
    let command;
    try {
      command = JSON.parse(line);
    } catch {
      return;
    }
    handle(win, command).then(
      (result) => emit({ event: 'reply', id: command.id, ok: true, ...result }),
      (error) => emit({ event: 'reply', id: command.id, ok: false, error: String(error) }),
    );
  });
});
