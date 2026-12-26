// The overlay under test: APT main (.build/vendor/apt/main/dist/main.js) in a temp home (as the e2e's makeHome: appData
// moved there, the daemon's settings.json and token), behind a wrapper that reports what the native addons and Electron
// did as `ew-sim: <json>` lines on stderr. The wrapper only listens: APT's code runs unchanged.
import type { ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseJson } from '@exile-workbench/contracts';
import { z } from 'zod';
import type { Spawn } from './fake-game-client.ts';
import { assertIsolated, type Env } from './isolation.ts';

const SimLineSchema = z.looseObject({ sim: z.string() });
export type SimLine = z.infer<typeof SimLineSchema>;

export type OverlayRun = {
  readonly home: string;
  readonly child: ChildProcess;
  readonly lines: readonly SimLine[];
  readonly stderr: () => string;
  readonly devtoolsPort: () => string | null;
};

/** The console message the page logs to make main report its windows (visible, bounds). */
export const WINDOWS_PROBE = 'ew-sim:windows';

const DEVTOOLS = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//u;
const SIM_LINE = /^ew-sim: (.*)$/gmu;

const wrapper = (roaming: string, mainJs: string): string => {
  const from = JSON.stringify(dirname(mainJs));
  return [
    "'use strict';",
    "const { app, BrowserWindow, dialog, globalShortcut } = require('electron');",
    "const say = (o) => process.stderr.write('ew-sim: ' + JSON.stringify(o) + '\\n');",
    "process.on('uncaughtException', (e) => { say({ sim: 'crash', error: String(e && e.stack) }); app.exit(3); });",
    `app.setPath('appData', ${JSON.stringify(roaming)});`,
    `const near = (name) => require(require.resolve(name, { paths: [${from}] }));`,
    // The same module instances APT main loads: require caches by resolved path.
    "try { const { OverlayController } = near('electron-overlay-window');",
    "  for (const name of ['attach', 'detach', 'focus', 'blur']) OverlayController.events.on(name, (e) => say({ sim: 'overlay-' + name, hasAccess: e && e.hasAccess, isFullscreen: e && e.isFullscreen }));",
    "} catch (e) { say({ sim: 'addon-error', addon: 'electron-overlay-window', error: String(e) }); }",
    "try { const { uIOhook } = near('uiohook-napi');",
    "  uIOhook.on('keydown', (e) => say({ sim: 'hook-keydown', keycode: e.keycode, ctrl: e.ctrlKey, alt: e.altKey }));",
    "} catch (e) { say({ sim: 'addon-error', addon: 'uiohook-napi', error: String(e) }); }",
    'const register = globalShortcut.register.bind(globalShortcut);',
    "globalShortcut.register = (accelerator, cb) => { const ok = register(accelerator, () => { say({ sim: 'hotkey-fired', accelerator }); cb(); }); say({ sim: 'hotkey-registered', accelerator, ok }); return ok; };",
    'const unregisterAll = globalShortcut.unregisterAll.bind(globalShortcut);',
    "globalShortcut.unregisterAll = () => { say({ sim: 'hotkeys-unregistered' }); unregisterAll(); };",
    'const showMessageBox = dialog.showMessageBox.bind(dialog);',
    "dialog.showMessageBox = (...args) => { const opts = args.at(-1); say({ sim: 'notice', message: opts && opts.message }); return showMessageBox(...args); };",
    "app.on('web-contents-created', (_, page) => { page.on('console-message', (event, ...rest) => {",
    `  if ((event.message ?? rest[1]) !== ${JSON.stringify(WINDOWS_PROBE)}) return;`,
    "  say({ sim: 'windows', windows: BrowserWindow.getAllWindows().map((w) => ({ visible: w.isVisible(), bounds: w.getBounds(), title: w.getTitle() })) });",
    '}); });',
    `require(${JSON.stringify(mainJs)});`,
    '',
  ].join('\n');
};

/** Starts APT main on the given daemon; the caller ends `child` (by PID tree) and removes `home`. */
export const startOverlay = (opts: {
  readonly spawn: Spawn;
  readonly electron: string;
  readonly mainJs: string;
  readonly daemon: { readonly port: number; readonly token: string };
  readonly env: Env;
}): OverlayRun => {
  // The overlay attaches over the game window and registers global hotkeys: the sandbox's only.
  assertIsolated(opts.env);
  const home = mkdtempSync(join(tmpdir(), 'ew-overlay-sim-'));
  const roaming = join(home, 'Roaming');
  const data = join(home, 'Local', 'ExileWorkbench');
  const app = join(home, 'app');
  for (const dir of [roaming, data, app]) {
    mkdirSync(dir, { recursive: true });
  }
  writeFileSync(
    join(data, 'settings.json'),
    JSON.stringify({ daemon: { port: opts.daemon.port } }),
  );
  writeFileSync(join(data, 'daemon-token'), opts.daemon.token);
  writeFileSync(join(app, 'package.json'), '{"name":"ew-overlay-sim","main":"main.cjs"}');
  writeFileSync(join(app, 'main.cjs'), wrapper(roaming, opts.mainJs));
  const child = opts.spawn(opts.electron, [app, '--remote-debugging-port=0'], {
    cwd: home,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  const chunks: string[] = [];
  const lines: SimLine[] = [];
  child.stderr?.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf8');
    chunks.push(text);
    // A line split across two chunks fails to parse and is dropped here; overlay-stderr.log keeps it.
    for (const match of text.matchAll(SIM_LINE)) {
      const line = parseJson(match[1] ?? '', SimLineSchema, 'ew-sim line');
      if (line.ok) {
        lines.push(line.value);
      }
    }
  });
  return {
    home,
    child,
    lines,
    stderr: () => chunks.join(''),
    devtoolsPort: () => DEVTOOLS.exec(chunks.join(''))?.[1] ?? null,
  };
};
