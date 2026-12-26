// @layer unit. S16 R53 to R56, AC53, AC55, AC56: the check after a sign-in saves one confirmed cookie, and every other end saves nothing, says why in words and never names the value. Fake page, cookie and daemon.
import { flush } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { createLoginCheck, type IdentitySaved, type LoginCheckDeps } from './login-check.ts';

type DaemonAnswer = Awaited<ReturnType<LoginCheckDeps['client']['settings']>>;

const VALUE = '0123456789abcdef0123456789abcdef';
const pageOf = (slug: string) => ({
  status: 200,
  redirected: false,
  body: `<a href="/account/view-profile/${slug}">x</a>`,
});
const answer = (status: number, body: string): DaemonAnswer => ({
  kind: 'answer',
  status,
  body,
  contentType: 'application/json',
  retryAfter: null,
  rateHeaders: {},
});
const settingsOf = (trade: unknown): DaemonAnswer =>
  answer(
    200,
    JSON.stringify({
      ok: true,
      sections: [{ name: 'trade', schema: null, value: trade, restartNeeded: true }],
    }),
  );
const DOWN = { kind: 'unreachable', cause: 'connect ECONNREFUSED' } as const satisfies DaemonAnswer;

type World = {
  readonly claims?: readonly (() => Promise<unknown>)[];
  readonly cookie?: string | null;
  /** The cookie from its second read on. */
  readonly cookieThen?: string;
  readonly loaded?: () => Promise<void>;
  readonly settings?: DaemonAnswer | Promise<DaemonAnswer>;
  readonly save?: DaemonAnswer;
  readonly late?: boolean;
  /** S16 R57: the sign-in of a plugin's identity, its account and the plugin's answer to the save. */
  readonly identity?: { readonly account: string; readonly answer: IdentitySaved };
};

const world = (w: World = {}) => {
  const claims = [...(w.claims ?? [async () => Promise.resolve(pageOf('Exile-1234'))])];
  const posts: string[] = [];
  const handed: string[] = [];
  const seen = { asks: 0, cookieReads: 0, posts, saved: 0 };
  const plugin = { settingsReads: 0, handed };
  const identity =
    w.identity === undefined
      ? {}
      : {
          identity: {
            account: w.identity.account,
            save: async (value: string) => {
              handed.push(value);
              return Promise.resolve(w.identity?.answer ?? { kind: 'saved' as const });
            },
          },
        };
  const waits: number[] = [];
  const stops = { count: 0 };
  const said: string[] = [];
  const lines: string[] = [];
  const window = { open: true };
  const check = createLoginCheck({
    ...identity,
    client: {
      settings: async () => {
        plugin.settingsReads += 1;
        return Promise.resolve(w.settings ?? settingsOf({}));
      },
      saveSession: async (value) => {
        posts.push(value);
        return Promise.resolve(w.save ?? answer(200, '{"ok":true}'));
      },
    },
    ask: async () => {
      seen.asks += 1;
      return (claims.shift() ?? (async () => Promise.reject(new Error(VALUE))))();
    },
    cookie: async () => {
      seen.cookieReads += 1;
      const then = seen.cookieReads > 1 ? w.cookieThen : undefined;
      return Promise.resolve(then ?? (w.cookie === undefined ? VALUE : w.cookie));
    },
    loaded: w.loaded ?? (async () => Promise.resolve()),
    stopLoading: () => {
      stops.count += 1;
    },
    wait: async (ms) => {
      waits.push(ms);
      return w.late === true ? Promise.resolve() : new Promise<void>(() => undefined);
    },
    open: () => window.open,
    say: (text) => said.push(text),
    saved: () => {
      seen.saved += 1;
    },
    log: (line) => lines.push(line),
  });
  return { check, seen, plugin, said, lines, window, waits, stops };
};

describe('login check of a plugin identity (S16 R57, AC60)', () => {
  const SECOND = { account: 'Second#4321', answer: { kind: 'saved' } } as const;

  it('the account prepare named, in other letter case, hands the cookie to the plugin only: no Configure read, no home save', async () => {
    const w = world({
      claims: [async () => Promise.resolve(pageOf('second-4321'))],
      identity: { ...SECOND, account: 'SECOND#4321' },
    });
    w.check.arrived();
    await flush(40);
    expect(w.plugin).toEqual({ settingsReads: 0, handed: [VALUE] });
    expect(w.seen).toMatchObject({ posts: [], saved: 1 });
    expect(w.said).toEqual([]);
  });

  it('another account saves nothing and names both, the window stays', async () => {
    const w = world({ identity: SECOND });
    w.check.arrived();
    await flush(40);
    expect(w.plugin.handed).toEqual([]);
    expect(w.seen).toMatchObject({ posts: [], saved: 0 });
    expect(w.said).toEqual([
      'This is not the account Second#4321: you signed in as Exile#1234, so nothing was saved.',
    ]);
    expect(w.lines.join('\n')).not.toMatch(/Exile|Second/u);
  });

  it.each<readonly [string, IdentitySaved, string]>([
    [
      'the plugin refuses',
      { kind: 'refused', why: 'Its exit is not checked now.' },
      'Its exit is not checked now.',
    ],
    ['no answer came', { kind: 'not-known' }, 'it is not known whether the session was saved'],
  ])('%s: the words say it, never the paste field nor the value', async (_name, answer, why) => {
    const w = world({
      claims: [async () => Promise.resolve(pageOf('Second-4321'))],
      identity: { ...SECOND, answer },
    });
    w.check.arrived();
    await flush(40);
    expect(w.seen.saved).toBe(0);
    expect(w.said).toHaveLength(1);
    expect(w.said[0]).toContain(why);
    expect(w.said[0]).not.toContain('Configure');
    expect([...w.said, ...w.lines].join('\n')).not.toContain(VALUE);
  });
});

describe('login check', () => {
  it('a confirmed account saves the cookie once and silently, the own name in other letter case', async () => {
    const w = world({ settings: settingsOf({ ownAccounts: ['EXILE#1234'] }) });
    w.check.arrived();
    await flush(40);
    expect(w.seen).toEqual({ asks: 1, cookieReads: 2, posts: [VALUE], saved: 1 });
    expect(w.said).toEqual([]);
    expect(w.lines).toEqual(['login: the session is saved']);
  });

  it('with no own account named, a blank name included, the cookie is saved and the words name its account', async () => {
    for (const settings of [settingsOf({}), settingsOf({ ownAccounts: ['', '  '] })]) {
      const w = world({ settings });
      w.check.arrived();
      await flush(40);
      expect(w.seen).toMatchObject({ posts: [VALUE], saved: 1 });
      expect(w.said).toHaveLength(1);
      expect(w.said[0]).toContain('session of Exile#1234 is saved');
      expect(w.lines).toEqual(['login: the session is saved']);
    }
  });

  it('a blank own name beside a real one is not named in the refusal', async () => {
    const w = world({ settings: settingsOf({ ownAccounts: ['', 'Owner#0001'] }) });
    w.check.arrived();
    await flush(40);
    expect(w.seen.posts).toEqual([]);
    expect(w.said[0]).toContain('Configure names Owner#0001 as');
  });

  it('a session that changed since the question is not the account asked about: nothing is saved', async () => {
    const other = VALUE.replaceAll('0', 'f');
    const w = world({ cookieThen: other });
    w.check.arrived();
    await flush(40);
    expect(w.seen).toEqual({ asks: 1, cookieReads: 2, posts: [], saved: 0 });
    expect(w.said[0]).toContain('session changed while it was checked');
    expect([...w.said, ...w.lines].join('\n')).not.toMatch(new RegExp(`${VALUE}|${other}`, 'u'));
  });

  it('a page that arrives while the settings are read: the first account is not saved, the new one is asked', async () => {
    const settings = Promise.withResolvers<DaemonAnswer>();
    const w = world({
      settings: settings.promise,
      claims: [
        async () => Promise.resolve(pageOf('Exile-1234')),
        async () => Promise.resolve({ status: 0, redirected: true, body: '' }),
      ],
    });
    w.check.arrived();
    await flush(40);
    w.check.arrived();
    settings.resolve(settingsOf({}));
    await flush(40);
    expect(w.seen).toMatchObject({ asks: 2, posts: [], saved: 0 });
  });

  it('the question and its own limit start once the page stopped loading, and a page that never stops is stopped', async () => {
    const loading = Promise.withResolvers<undefined>();
    const slow = world({ loaded: async () => loading.promise });
    slow.check.arrived();
    await flush(40);
    expect(slow.seen.asks).toBe(0);
    expect(slow.waits).toHaveLength(1);
    loading.resolve(undefined);
    await flush(40);
    expect(slow.seen.saved).toBe(1);
    expect(slow.stops.count).toBe(0);
    const [load = 0, ask = 0] = slow.waits;
    expect(load).toBeGreaterThan(ask);

    const stuck = world({ loaded: async () => new Promise(() => undefined), late: true });
    stuck.check.arrived();
    await flush(40);
    expect(stuck.stops.count).toBe(1);
    expect(stuck.seen.asks).toBe(1);
  });

  it('a save the daemon never answered is said as unknown, never as not saved', async () => {
    const w = world({ save: { kind: 'unreachable', cause: 'TimeoutError' } });
    w.check.arrived();
    await flush(40);
    expect(w.seen.saved).toBe(0);
    expect(w.said[0]).toContain('it is not known whether the session was saved');
    expect([...w.said, ...w.lines].join('\n')).not.toContain('nothing was saved');
    expect(w.lines.join('\n')).not.toContain('nothing saved');
  });

  it('another account saves nothing, names both accounts to the user and none in the log', async () => {
    const w = world({ settings: settingsOf({ ownAccounts: ['Owner#0001'] }) });
    w.check.arrived();
    await flush(40);
    expect(w.seen).toEqual({ asks: 1, cookieReads: 1, posts: [], saved: 0 });
    expect(w.said).toHaveLength(1);
    expect(w.said[0]).toContain('You signed in as Exile#1234, but Configure names Owner#0001');
    expect(w.lines.join('\n')).not.toMatch(/Exile|Owner/u);
  });

  it('a signed-out visitor is not said and his cookie is not saved', async () => {
    const w = world({
      claims: [async () => Promise.resolve({ status: 0, redirected: true, body: '' })],
    });
    w.check.arrived();
    await flush(40);
    expect(w.seen).toEqual({ asks: 1, cookieReads: 1, posts: [], saved: 0 });
    expect(w.said).toEqual([]);
  });

  it.each<readonly [string, World, string]>([
    [
      'the site refuses the question',
      { claims: [async () => Promise.resolve({ status: 403, redirected: false, body: VALUE })] },
      'it answered HTTP 403',
    ],
    [
      'the page names no account',
      { claims: [async () => Promise.resolve({ ...pageOf('x'), body: VALUE })] },
      'its page names no account',
    ],
    [
      'the page answers something else',
      { claims: [async () => Promise.resolve({ account: 'Exile#1234', value: VALUE })] },
      'its answer is unreadable',
    ],
    ['the question fails', { claims: [] }, 'it did not answer'],
    [
      'the page never answers',
      { claims: [async () => new Promise(() => undefined)], late: true },
      'it did not answer',
    ],
    ['no cookie is set', { cookie: null }, 'it set no session cookie'],
    ['the cookie has another form', { cookie: `${VALUE}0` }, 'it set no session cookie'],
    [
      'the daemon is down at the settings',
      { settings: DOWN },
      'did not say which account is yours',
    ],
    [
      'the own accounts are unreadable',
      { settings: settingsOf({ ownAccounts: 'Owner#0001' }) },
      'did not say which account is yours',
    ],
    [
      'the daemon token is not readable at the save',
      { save: { kind: 'no-token', cause: 'ENOENT' } },
      'the daemon could not be asked',
    ],
    ['the daemon refuses', { save: answer(500, VALUE) }, 'did not store it (HTTP 500)'],
  ])('%s: nothing is saved, the words say why and name the paste field', async (_name, w, why) => {
    const run = world(w);
    run.check.arrived();
    await flush(40);
    expect(run.seen.saved).toBe(0);
    expect(run.said).toHaveLength(1);
    expect(run.said[0]).toContain(why);
    expect(run.said[0]).toContain('paste the POESESSID cookie in Configure');
    expect([...run.said, ...run.lines].join('\n')).not.toContain(VALUE);
  });

  it('a window closed while the check runs saves nothing and says nothing', async () => {
    const asked = Promise.withResolvers<unknown>();
    const w = world({ claims: [async () => asked.promise] });
    w.check.arrived();
    w.window.open = false;
    asked.resolve(pageOf('Exile-1234'));
    await flush(40);
    expect(w.seen.posts).toEqual([]);
    expect(w.seen.saved).toBe(0);
    expect(w.said).toEqual([]);
  });

  it('a page that arrives during a check gets one more check and the first failure is not said', async () => {
    const w = world({
      claims: [
        async () => Promise.reject(new Error('the page left')),
        async () => Promise.resolve(pageOf('Exile-1234')),
      ],
    });
    w.check.arrived();
    w.check.arrived();
    w.check.arrived();
    await flush(80);
    expect(w.seen).toMatchObject({ asks: 2, posts: [VALUE], saved: 1 });
    expect(w.said.join()).not.toContain('did not answer');
  });
});
