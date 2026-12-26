// @layer unit. S38 R15-R17, AC10, AC14: the first start over the real supervisor and launcher wiring: a contact typed after a game switch restarts the reused daemon of this copy and waits for its process, never one of another build or folder; the wait goes on until the contact and the session both exist, then the chosen game's league is filled. Fake daemon process, network, Electron and clock.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import type { GameProfile } from '../host-config.ts';
import { missingNotice } from './first-start.ts';
import type { LauncherElectron, LauncherWindow } from './configure-window.ts';
import { OWN_PLACE, readyAfter, world, type ReusedDaemon } from './supervisor.testkit.ts';
import { wireLauncher } from './wire-launcher.ts';

const POE2_LEAGUES = readFixture('apps/overlay/src/main/launcher/fixtures/leagues-r1.json');
const POE1_LEAGUES = readFixture(
  'apps/daemon/src/modules/settings/fixtures/poe1-leagues-2026-08-28.json',
);
const REUSED = { ...OWN_PLACE, holdsLockMs: 30_000 } as const satisfies ReusedDaemon;

/** A window whose loaded pages are recorded; every other member does nothing. */
const electronOf = (opened: string[]): LauncherElectron => ({
  app: { once: () => undefined },
  BrowserWindow: class implements LauncherWindow {
    readonly loadURL = async (url: string): Promise<void> => {
      opened.push(url);
      return Promise.resolve();
    };
    readonly show = (): void => undefined;
    readonly focus = (): void => undefined;
    readonly hide = (): void => undefined;
    readonly destroy = (): void => undefined;
    readonly isDestroyed = (): boolean => false;
    readonly once = (): void => undefined;
    readonly on = (): void => undefined;
    readonly webContents = {
      on: () => undefined,
      setWindowOpenHandler: () => undefined,
      executeJavaScript: async () => Promise.resolve(),
    };
  },
  session: {
    fromPartition: () => ({
      setPermissionRequestHandler: () => undefined,
      setPermissionCheckHandler: () => undefined,
    }),
  },
  shell: { openExternal: async () => Promise.resolve() },
});

type Start = {
  readonly game: GameProfile;
  readonly reused?: ReusedDaemon;
  readonly trade?: Record<string, unknown>;
  readonly session?: boolean;
  /** The stored contact came after the daemon's start. */
  readonly contactLate?: boolean;
};

/** A clean machine's daemon: its trade module runs only when the contact was stored before its start, and GGG answers only with a session. */
const firstStart = async (start: Start) => {
  const trade: Record<string, unknown> = { ...start.trade };
  const state = {
    session: start.session ?? false,
    contactAtStart: start.contactLate === true ? undefined : trade['contact'],
  };
  const puts: unknown[] = [];
  const w = world({
    upAtStart: start.reused !== undefined,
    ...(start.reused === undefined ? {} : { reused: start.reused }),
    onSpawn: (proc, scene) => {
      state.contactAtStart = trade['contact'];
      readyAfter(0)(proc, scene);
    },
    answer: (path, method, body) => {
      const on = typeof state.contactAtStart === 'string';
      if (path === '/status') {
        return {
          status: 200,
          body: {
            modules: [{ name: 'trade', state: on ? 'ready' : 'off' }],
            session: state.session,
            config: {
              poe1League: trade['poe1League'] ?? '',
              poe2League: trade['poe2League'] ?? '',
            },
          },
        };
      }
      if (path === '/settings') {
        const section = { name: 'trade', schema: null, value: trade, restartNeeded: true };
        return { status: 200, body: { ok: true, sections: [section] } };
      }
      if (path === '/settings/trade' && method === 'PUT') {
        puts.push(body);
        Object.assign(trade, body);
        return { status: 200, body: { ok: true, restartNeeded: true } };
      }
      if (path === '/trade2/account') {
        return { status: 200, body: { ok: true, account: 'Exile#1234' } };
      }
      const list = { '/trade2/data/leagues': POE2_LEAGUES, '/trade/data/leagues': POE1_LEAGUES };
      const found: unknown = path in list ? Reflect.get(list, path) : null;
      if (typeof found !== 'string') {
        return null;
      }
      return on && state.session
        ? { status: 200, body: found }
        : { status: on ? 401 : 503, body: { error: { code: 1, message: 'no' } } };
    },
  });
  w.supervisor.start();
  await w.clock.advance(1000);
  const view = w.supervisor.view();
  if (view.kind !== 'running') {
    throw new Error(`the fake daemon is ${view.kind}`);
  }
  const opened: string[] = [];
  const alerts: string[] = [];
  const wired = wireLauncher(view, {
    electron: electronOf(opened),
    options: { log: (line) => w.lines.push(line) },
    restart: w.supervisor.restart,
    icon: 'icon.ico',
    setActions: () => undefined,
    alert: (text) => alerts.push(text),
    wait: w.clock.wait,
    game: start.game,
  });
  await w.clock.advance(1000);
  return { w, wired, trade, state, puts, opened, alerts };
};

const shutdowns = (calls: readonly string[]): number =>
  calls.filter((call) => call === '/restart').length;

describe('a first start that ended in a game switch (S38 AC10)', () => {
  it('names both missing items once, restarts the reused daemon once the contact is stored, waits for its process and not its port, and fills the league once the session is there', async () => {
    const f = await firstStart({ game: 'poe2', reused: REUSED });
    expect(f.alerts).toEqual([missingNotice({ contact: false, session: false })]);
    expect(f.opened).toEqual(['http://127.0.0.1:17860/hub/launcher.html?game=poe2']);

    f.trade['contact'] = 'me@example.com';
    await f.w.clock.advance(10_000);
    // The port closed at once, the old process holds daemon.lock for 30 s more: nothing is spawned beside it.
    expect(shutdowns(f.w.calls)).toBe(1);
    expect(f.w.procs).toHaveLength(0);
    await f.w.clock.advance(30_000);
    expect(f.w.procs).toHaveLength(1);
    expect(f.w.supervisor.view()).toMatchObject({ kind: 'running', origin: 'started' });
    expect(f.puts).toEqual([]);

    f.state.session = true;
    await f.w.clock.advance(5000);
    await f.wired.filled;
    expect(f.puts).toEqual([
      { contact: 'me@example.com', ownAccounts: ['Exile#1234'], poe2League: 'Forbidden Rites' },
    ]);
    expect(f.alerts).toHaveLength(1);
    expect(f.opened).toHaveLength(1);
  });

  it('a reused daemon whose contact was stored before this overlay started is restarted too, with nothing asked when the session is there', async () => {
    const f = await firstStart({
      game: 'poe2',
      reused: { ...REUSED, holdsLockMs: 0 },
      session: true,
      trade: { contact: 'me@example.com' },
      contactLate: true,
    });
    await f.w.clock.advance(5000);
    await f.wired.filled;
    expect(f.alerts).toEqual([]);
    // One for the contact, one for the league the fill wrote.
    expect(shutdowns(f.w.calls)).toBe(2);
    expect(f.trade['poe2League']).toBe('Forbidden Rites');
  });

  it('a switch after the contact and the session were stored: the league the fill writes restarts the reused daemon, so it applies', async () => {
    const f = await firstStart({
      game: 'poe2',
      reused: { ...REUSED, holdsLockMs: 0 },
      session: true,
      trade: { contact: 'me@example.com', ownAccounts: ['Me#1'], poe1League: 'Allflame' },
    });
    await f.w.clock.advance(5000);
    await f.wired.filled;
    expect(f.trade).toMatchObject({ poe1League: 'Allflame', poe2League: 'Forbidden Rites' });
    expect(shutdowns(f.w.calls)).toBe(1);
    expect(f.w.supervisor.view()).toMatchObject({ kind: 'running', origin: 'started' });
  });

  it('a daemon of another build, of another folder, or one that does not say its folder is never stopped, and the start says so', async () => {
    const others: readonly ReusedDaemon[] = [
      { ...REUSED, revision: 'b'.repeat(40) },
      { ...REUSED, dir: 'D:\\checkout\\apps\\daemon\\dist' },
      { ...REUSED, dir: null },
    ];
    for (const reused of others) {
      const f = await firstStart({ game: 'poe2', reused });
      f.trade['contact'] = 'me@example.com';
      await f.w.clock.advance(60_000);
      expect(shutdowns(f.w.calls)).toBe(0);
      expect(f.w.procs).toHaveLength(0);
      expect(f.alerts).toHaveLength(2);
      expect(f.alerts[1]).toContain('another copy of Exile Workbench runs the daemon');
      f.wired.ui?.destroy();
      await f.w.clock.advance(5000);
    }
  });
});

describe('the wait (S38 R17)', () => {
  it('a typed text that is no plain e-mail is no contact: nothing restarts and the wait goes on', async () => {
    const f = await firstStart({ game: 'poe2' });
    f.trade['contact'] = 'just a name';
    await f.w.clock.advance(20_000);
    expect(shutdowns(f.w.calls)).toBe(0);
    expect(f.puts).toEqual([]);
  });

  it('PoE1 gets its own league from its own list, the current challenge softcore one', async () => {
    const f = await firstStart({ game: 'poe1' });
    f.trade['contact'] = 'me@example.com';
    f.state.session = true;
    await f.w.clock.advance(10_000);
    await f.wired.filled;
    expect(f.trade).toMatchObject({ poe1League: 'Allflame' });
    expect(f.trade).not.toHaveProperty('poe2League');
    expect(f.opened[0]).toContain('?game=poe1');
  });

  it('a stored contact with no session and no league names the session alone, and a start with its league set asks for nothing', async () => {
    const half = await firstStart({ game: 'poe2', trade: { contact: 'me@example.com' } });
    expect(half.alerts).toEqual([missingNotice({ contact: true, session: false })]);
    expect(half.alerts[0]).not.toContain('e-mail');

    const set = await firstStart({
      game: 'poe2',
      trade: { contact: 'me@example.com', poe2League: 'Dawn', ownAccounts: ['Me#1'] },
    });
    await set.wired.filled;
    expect(set.alerts).toEqual([]);
    expect(set.opened).toEqual([]);
    expect(set.puts).toEqual([]);
  });

  it('a quit ends the wait: no read follows', async () => {
    const f = await firstStart({ game: 'poe2' });
    f.wired.ui?.destroy();
    await f.w.clock.advance(5000);
    await f.wired.filled;
    const reads = f.w.calls.length;
    await f.w.clock.advance(20_000);
    expect(f.w.calls).toHaveLength(reads);
  });
});
