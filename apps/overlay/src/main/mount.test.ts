// @layer module. S6 R28: a mount whose start threw answers the old-overlay check as a failure, never a rejection, and leaves no unhandled rejection; fake Electron app. S16 R9, R10, R12, R23: the launcher wiring after the launch settles, over a fake client, Electron and clock.
import { readFixture } from '@exile-workbench/config/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { createClock } from '../adapters/clock.ts';
import type { DaemonClient } from './daemon-client/client.ts';
import type { LauncherElectron } from './launcher/configure-window.ts';
import { NoWindow } from './launcher/no-window.testkit.ts';
import type { LauncherActions } from './launcher/tray-actions.ts';
import { wireLauncher } from './launcher/wire-launcher.ts';
import { screenAction } from '../poe2-panel/quick/screen-key.ts';
import { ewRouteDeps, mountEw, noticeBox, wireProgress } from './mount.ts';

const APP_DATA = 'C:\\Users\\someone\\AppData\\Roaming';

const unread = (): never => {
  throw new Error('read after a failed start');
};

type Answer = Awaited<ReturnType<DaemonClient['status']>>;
type Wired = Parameters<typeof wireLauncher>[0];

const answer = (status: number, body: string): Answer => ({
  kind: 'answer',
  status,
  body,
  contentType: 'application/json',
  retryAfter: null,
  rateHeaders: {},
});
const LEAGUES = readFixture('apps/overlay/src/main/launcher/fixtures/leagues-r1.json');
const HUB_URL = 'http://127.0.0.1:17860/hub/';
const CONFIGURE_URL = 'http://127.0.0.1:17860/hub/launcher.html';

// No window is built unless Configure is pressed: only openExternal is recorded.
const launcherElectron = (opened: string[]): LauncherElectron => ({
  BrowserWindow: NoWindow,
  app: { once: () => undefined },
  session: { fromPartition: unread },
  shell: {
    openExternal: async (url) => {
      opened.push(url);
      return Promise.resolve();
    },
  },
});

const UNREACHABLE = {
  kind: 'unreachable',
  cause: 'connect ECONNREFUSED',
} as const satisfies Answer;
const STATUS = answer(
  200,
  '{"protocol":1,"ready":true,"session":true,"modules":[],"config":{"poe2League":""}}',
);

type Phase = { clock: number; phase: 'up' | 'down' };

/** A daemon whose trade league is empty: up until POST /shutdown, then gone until spawned, then ready again. */
const fakeClient = (calls: string[]) => {
  const state: Phase = { clock: 0, phase: 'up' };
  const client = {
    status: async () => {
      calls.push('status');
      return Promise.resolve(state.phase === 'down' ? UNREACHABLE : STATUS);
    },
    settings: async () => {
      calls.push('settings');
      const value = { contact: 'me@example.com', ownAccounts: ['Me#1234'] };
      const section = { name: 'trade', schema: null, value };
      return Promise.resolve(
        answer(200, JSON.stringify({ ok: true, sections: [{ ...section, restartNeeded: true }] })),
      );
    },
    leagues: async () => {
      calls.push('leagues');
      return Promise.resolve(answer(200, LEAGUES));
    },
    trade: async () => {
      calls.push('trade');
      return Promise.resolve(UNREACHABLE);
    },
    account: async () => {
      calls.push('account');
      return Promise.resolve(answer(200, '{"ok":true,"account":"Exile#1234"}'));
    },
    putSettings: async (section: string) => {
      calls.push(`put ${section}`);
      return Promise.resolve(answer(200, '{"ok":true,"restartNeeded":true}'));
    },
    shutdown: async () => {
      calls.push('shutdown');
      state.phase = 'down';
      return Promise.resolve(answer(200, '{"ok":true}'));
    },
    saveSession: async () => {
      calls.push('saveSession');
      return Promise.resolve(answer(200, '{"ok":true}'));
    },
    // S48 R40: no plugin offers a sign-in here.
    plugin: async () => Promise.resolve({ kind: 'unreachable' as const, cause: 'no plugin here' }),
    hubUrl: HUB_URL,
    configureUrl: CONFIGURE_URL,
  };
  return { client, state };
};

const launcherWorld = (origin: 'started' | 'reused') => {
  const calls: string[] = [];
  const lines: string[] = [];
  const opened: string[] = [];
  const set: LauncherActions[] = [];
  const { client } = fakeClient(calls);
  const settled: Wired = { kind: 'running', origin, client };
  const wire = (launch: Wired = settled) =>
    wireLauncher(launch, {
      electron: launcherElectron(opened),
      options: { log: (line) => lines.push(line) },
      // S16 R30: the supervisor's deliberate restart, which tells a reused daemon only (supervisor.test.ts).
      restart: async (why) => {
        calls.push(`restart ${why}`);
        return Promise.resolve({ ok: true, value: undefined });
      },
      icon: 'C:\\repo\\.build\\brand\\icon.ico',
      setActions: (actions) => {
        calls.push('setActions');
        set.push(actions);
      },
      alert: undefined,
      wait: async () => Promise.resolve(),
      game: 'poe2',
    });
  return { wire, calls, lines, opened, set };
};

describe('mount launcher', () => {
  it('after a running launch the first-league step runs once, hands its restart to the supervisor deliberate restart seam, and the tray actions are set after the launch settles', async () => {
    const started = launcherWorld('started');
    const wired = started.wire();
    // The actions are set at once, before the fill's first read settles.
    expect(started.calls).toEqual(['setActions', 'status']);
    await wired.filled;
    expect(started.calls.filter((call) => call === 'leagues')).toHaveLength(1);
    expect(started.calls.filter((call) => call === 'put trade')).toHaveLength(1);
    expect(started.calls.filter((call) => call.startsWith('restart'))).toEqual([
      'restart league Forbidden Rites written',
    ]);
    started.set[0]?.openHub();
    expect(started.opened).toEqual([HUB_URL]);

    const failed = launcherWorld('started');
    const none = failed.wire({ kind: 'failed', reason: 'port 17860 is taken' });
    await none.filled;
    expect(none.ui).toBeNull();
    expect(failed.calls).toEqual(['setActions']);
  });
});

describe('mount', () => {
  const unhandled: unknown[] = [];
  const record = (reason: unknown): void => {
    unhandled.push(reason);
  };
  afterEach(() => {
    process.off('unhandledRejection', record);
  });

  /** A mount whose start failed: what it answers by itself still stands. */
  const failedStart = () =>
    mountEw(
      { server: unread, windowEvents: unread, events: unread },
      {
        app: {
          getPath: (name) => {
            if (name === 'userData') {
              throw new Error('userData unavailable');
            }
            return APP_DATA;
          },
          setPath: () => undefined,
          whenReady: async () => Promise.resolve(),
          getAppPath: unread,
          exit: unread,
          relaunch: unread,
          quit: unread,
        },
        showNotice: unread,
        electron: launcherElectron([]),
      },
    );

  it("a screen price key the player gave another action stays that action's: ours alone is dropped (S39 R1)", () => {
    const ours = screenAction({ screenPriceKey: 'Alt + G' });
    const chat = { shortcut: 'Alt + G', action: { type: 'paste-in-chat', text: '/hideout' } };
    const other = { shortcut: 'Alt + D', action: { type: 'copy-item', target: 'price-check' } };
    const shortcutsOf = (shortcuts: readonly unknown[]) =>
      failedStart().hostConfig({ shortcuts }, { documents: 'C:\\Docs' })['shortcuts'];

    expect(shortcutsOf([other, ours])).toEqual([other, ours]);
    expect(shortcutsOf([chat, other, ours])).toEqual([chat, other]);
  });

  it('a start that throws answers the check as a failure naming why, twice, with no unhandled rejection', async () => {
    process.on('unhandledRejection', record);
    const mount = failedStart();
    const first = await mount.hotkeyCheck();
    const second = await mount.hotkeyCheck();
    // Node reports an unhandled rejection after the microtask queue drains.
    await createClock().wait(0);

    expect(first).toEqual({ ok: false, error: 'userData unavailable' });
    expect(second).toEqual(first);
    expect(unhandled).toEqual([]);
  });

  it("the notice dialog is titled Exile Workbench, not Electron's app name", () => {
    expect(noticeBox('old overlay runs')).toEqual({
      type: 'warning',
      title: 'Exile Workbench',
      message: 'old overlay runs',
    });
  });
});

describe('mount progress', () => {
  it("the running launch's client opens the one bus at its busUrl with its own token cache, the daemon's hello and a progress frame are broadcast, and the stop closes the socket", () => {
    const token = 'ef'.repeat(32);
    const handlers = new Map<string, (...args: readonly unknown[]) => void>();
    const opened: string[] = [];
    const sent: string[] = [];
    const broadcast: unknown[] = [];
    let closed = 0;
    const stop = wireProgress(
      {
        busUrl: 'ws://127.0.0.1:17860/bus',
        tokens: { get: () => ({ ok: true, value: token }), clear: () => undefined },
      },
      {
        events: {
          sendEventTo: (target, event) => {
            broadcast.push([target, event.name]);
          },
        },
        log: () => undefined,
        clock: { after: () => () => undefined },
        random: () => 0.5,
        socket: (url) => {
          opened.push(url);
          return {
            send: (text) => sent.push(text),
            close: () => {
              closed += 1;
            },
            on: (event, listener) => handlers.set(event, listener),
          };
        },
      },
    );
    handlers.get('open')?.();
    const hello = { type: 'hello', protocol: 1, version: '0.1.0', revision: 'r', seq: 2 };
    handlers.get('message')?.(Buffer.from(JSON.stringify(hello)), false);
    handlers.get('message')?.(
      Buffer.from(
        JSON.stringify({
          type: 'telemetry',
          seq: 3,
          at: 1,
          kind: 'price.progress',
          data: {
            ask: '0123456789abcdef',
            phase: 'searching',
            search: { n: 1, of: 5 },
            wait: null,
            provisional: null,
          },
        }),
      ),
      false,
    );

    expect(opened).toEqual(['ws://127.0.0.1:17860/bus']);
    expect(sent).toEqual([JSON.stringify({ type: 'auth', token })]);
    expect(broadcast).toEqual([
      ['broadcast', 'MAIN->CLIENT::ew-daemon-ready'],
      ['broadcast', 'MAIN->CLIENT::ew-price-progress'],
    ]);
    stop();
    expect(closed).toBe(1);
  });
});

describe('mount ew routes', () => {
  it("hands a plugin's https open to Electron's shell.openExternal, the daemon and the log unchanged (S48 R14)", async () => {
    const opened: string[] = [];
    const daemon = async () => Promise.resolve({ kind: 'failed', reason: 'not started' } as const);
    const log = (): undefined => undefined;

    const deps = ewRouteDeps({ daemon, log, electron: launcherElectron(opened) });
    await deps.openExternal?.('https://example.invalid/a');

    expect(opened).toEqual(['https://example.invalid/a']);
    expect([deps.daemon, deps.log]).toEqual([daemon, log]);
  });
});
