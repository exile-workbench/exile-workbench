// @layer unit. S16 R50, R51, R54: what the launcher's wiring hands the login window and the Configure page. A fake builder and window; the window itself is login-window.e2e.test.ts's.
import { describe, expect, it } from 'vitest';
import type { LauncherWindow } from './configure-window.ts';
import type { TradeLoginDeps } from './login-window.ts';
import { wireLauncher, type LoginOffer } from './wire-launcher.ts';
import { TRADE_LOGIN } from './login-places.ts';
import type { LauncherActions } from './tray-actions.ts';

const unanswered = async (): Promise<never> => new Promise(() => undefined);
const client = {
  status: unanswered,
  leagues: unanswered,
  trade: unanswered,
  account: unanswered,
  settings: unanswered,
  putSettings: unanswered,
  shutdown: unanswered,
  saveSession: unanswered,
  plugin: unanswered,
  hubUrl: 'http://127.0.0.1:1/hub',
  configureUrl: 'http://127.0.0.1:1/hub/configure',
} as const;

type Seen = {
  readonly built: TradeLoginDeps[];
  readonly calls: string[];
  readonly urls: string[];
  readonly scripts: string[];
  readonly click: ((asked: { readonly url: string }) => unknown)[];
  readonly actions: LauncherActions[];
};

const wired = (offer: 'login window' | 'no login window') => {
  const seen: Seen = { built: [], calls: [], urls: [], scripts: [], click: [], actions: [] };
  class FakeWindow implements LauncherWindow {
    readonly webContents = {
      on: () => undefined,
      setWindowOpenHandler: (handler: (asked: { readonly url: string }) => unknown) => {
        seen.click.push(handler);
      },
      executeJavaScript: async (code: string) => {
        seen.scripts.push(code);
        return Promise.resolve();
      },
    };
    readonly loadURL = async (url: string) => {
      seen.urls.push(url);
      return Promise.resolve();
    };
    readonly show = () => undefined;
    readonly focus = () => undefined;
    readonly hide = () => undefined;
    readonly destroy = () => {
      seen.calls.push('configure destroyed');
    };
    readonly isDestroyed = () => false;
    readonly once = () => undefined;
    readonly on = () => undefined;
  }
  const login: LoginOffer = {
    build: (deps) => {
      seen.built.push(deps);
      return {
        open: () => seen.calls.push('login opened'),
        destroy: () => seen.calls.push('login destroyed'),
        shown: () => false,
      };
    },
    notice: (text) => seen.calls.push(`notice: ${text}`),
  };
  const { ui } = wireLauncher(
    { kind: 'running', origin: 'started', client },
    {
      electron: {
        app: { once: () => undefined },
        BrowserWindow: FakeWindow,
        shell: { openExternal: unanswered },
        session: {
          fromPartition: () => ({
            setPermissionRequestHandler: () => undefined,
            setPermissionCheckHandler: () => undefined,
          }),
        },
      },
      login: offer === 'login window' ? login : undefined,
      options: { log: () => undefined },
      restart: unanswered,
      icon: 'brand.ico',
      setActions: (actions) => seen.actions.push(actions),
      alert: undefined,
      wait: unanswered,
      game: 'poe2',
    },
  );
  seen.actions[0]?.configure();
  return { seen, ui };
};

describe('wireLauncher, the login window', () => {
  it('builds one window over the trade site in a partition that no file keeps', () => {
    const { seen } = wired('login window');
    expect(seen.built).toHaveLength(1);
    expect(seen.built[0]).toMatchObject({
      places: TRADE_LOGIN,
      partition: 'ew-trade-login-home',
      icon: 'brand.ico',
      client,
    });
    seen.built[0]?.notice('words');
    expect(seen.calls).toEqual(['notice: words']);
  });

  it('the Configure page is offered the button, its click opens the window, a save reaches the page', () => {
    const { seen } = wired('login window');
    expect(seen.urls).toEqual([`${client.configureUrl}?game=poe2&login=1`]);
    expect(seen.click[0]?.({ url: 'http://127.0.0.1:1/hub/session-login' })).toEqual({
      action: 'deny',
    });
    expect(seen.calls).toEqual(['login opened']);
    seen.built[0]?.saved();
    expect(seen.scripts.join('\n')).toContain('ew-session-saved');
  });

  it('the quit ends the login window before the Configure window', () => {
    const { seen, ui } = wired('login window');
    ui?.destroy();
    expect(seen.calls).toEqual(['login destroyed', 'configure destroyed']);
  });

  it('with no login window the page is not offered the button', () => {
    expect(wired('no login window').seen.urls).toEqual([`${client.configureUrl}?game=poe2`]);
  });
});
