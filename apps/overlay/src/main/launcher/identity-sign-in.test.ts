// @layer unit. S48 R40 to R43, S16 R57, R58 / AC45, AC46: the tray's identities from the ready plugins' lists, `prepare` before
// any window, one window per identity through the named proxy, the bus ask, and the session handed to the plugin's route.
// A fake plugin hop and a fake window builder.
import { flush } from '@exile-workbench/config/testing';
import type { JsonObject } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type { PluginHop } from '../ew-plugin-routes.ts';
import { createIdentitySignIn, signInKind, type SignInItem } from './identity-sign-in.ts';
import { TRADE_LOGIN } from './login-places.ts';
import type { TradeLoginDeps } from './login-window.ts';

type Hopped = Awaited<ReturnType<PluginHop>>;

const json = (status: number, body: unknown): Hopped => ({
  kind: 'answer',
  status,
  bytes: new TextEncoder().encode(JSON.stringify(body)),
  contentType: 'application/json',
});

const row = (name: string, state: 'ready' | 'off') => ({
  name,
  version: '1.0.0',
  api: 1,
  state,
  error: null,
  notice: null,
  hub: null,
  overlay: null,
  dataDir: `C:\\data\\plugin-data\\${name}`,
  writes: 0,
});

const PLUGINS = json(200, {
  ok: true,
  dataDir: 'C:\\data',
  plugins: [row('acme', 'ready'), row('bare', 'ready'), row('sleepy', 'off')],
});
const LIST = json(200, {
  identities: [
    { id: 'second', title: 'second' },
    { id: 'third', title: 'third' },
  ],
});
const PREPARED = json(200, { ok: true, proxyPort: 18001, account: 'Second#4321' });

const worldOf = (answers: Record<string, Hopped | (() => Promise<Hopped>)>) => {
  const asked: string[] = [];
  const bodies: (string | null)[] = [];
  const hop: PluginHop = async ({ method, path, body }) => {
    asked.push(`${method} ${path}`);
    bodies.push(body);
    const answer = answers[`${method} ${path}`] ?? json(404, { code: 'not_found' });
    return typeof answer === 'function' ? answer() : Promise.resolve(answer);
  };
  const built: TradeLoginDeps[] = [];
  const opens: number[] = [];
  const windows = { shown: false };
  const notices: string[] = [];
  const lines: string[] = [];
  const tray: (readonly SignInItem[])[] = [];
  const signIn = createIdentitySignIn({
    hop,
    build: (deps) => {
      built.push(deps);
      const index = built.length - 1;
      opens[index] = 0;
      return {
        open: () => {
          opens[index] = (opens[index] ?? 0) + 1;
          windows.shown = true;
        },
        shown: () => windows.shown,
        destroy: () => {
          windows.shown = false;
        },
      };
    },
    base: {
      places: TRADE_LOGIN,
      icon: '',
      client: {
        settings: async () => Promise.reject(new Error('home settings are never read')),
        saveSession: async () => Promise.reject(new Error('home store is never written')),
      },
      wait: async () => Promise.resolve(),
      log: (line) => lines.push(line),
      notice: (text) => notices.push(text),
    },
    setItems: (items) => tray.push(items),
  });
  return { signIn, asked, bodies, built, opens, windows, notices, lines, tray };
};

const LISTED = {
  'GET /v1/plugins': PLUGINS,
  'GET /v1/plugins/acme/sign-in': LIST,
} as const;

const SECOND = { plugin: 'acme', id: 'second', title: 'second' } as const;
const PREPARE = 'POST /v1/plugins/acme/sign-in/second/prepare';

describe('identity sign-in', () => {
  it('lists the identities of the ready plugins only; one that answers 404 offers none; the tray hears of a change once', async () => {
    const w = worldOf(LISTED);
    await w.signIn.refresh();
    await w.signIn.refresh();
    expect(w.tray).toEqual([[SECOND, { plugin: 'acme', id: 'third', title: 'third' }]]);
    expect(w.asked).not.toContain('GET /v1/plugins/sleepy/sign-in');
    expect(w.asked).toContain('GET /v1/plugins/bare/sign-in');
  });

  it('prepare first, then one window in the identity own partition through the named proxy, never home s', async () => {
    const w = worldOf({ ...LISTED, 'POST /v1/plugins/acme/sign-in/second/prepare': PREPARED });
    w.signIn.open(SECOND);
    await flush(20);
    expect(w.asked).toEqual(['POST /v1/plugins/acme/sign-in/second/prepare']);
    expect(w.built).toHaveLength(1);
    expect(w.built[0]?.partition).toBe('ew-sign-in.acme.second');
    expect(w.built[0]?.identity).toMatchObject({ proxyPort: 18001, account: 'Second#4321' });
    expect(w.opens).toEqual([1]);
  });

  it.each<readonly [string, Hopped | (() => Promise<Hopped>), string]>([
    [
      'a refusal',
      json(200, { ok: false, why: 'Its exit is not checked yet.' }),
      'Its exit is not checked yet.',
    ],
    [
      'an answer that is not JSON',
      { kind: 'answer', status: 200, bytes: new Uint8Array([60]), contentType: null },
      'no JSON',
    ],
    [
      'no answer',
      async () => Promise.resolve({ kind: 'unreachable', cause: 'TimeoutError' }),
      'could not be asked',
    ],
    ['a refused route', json(500, {}), 'HTTP 500'],
  ])('%s of prepare builds no window and says why', async (_name, answer, why) => {
    const w = worldOf({ 'POST /v1/plugins/acme/sign-in/second/prepare': answer });
    w.signIn.open(SECOND);
    await flush(20);
    expect(w.built).toEqual([]);
    expect(w.notices).toHaveLength(1);
    expect(w.notices[0]).toContain('Sign in: second did not open');
    expect(w.notices[0]).toContain(why);
  });

  it('a second ask while the window is open sends prepare, then shows it; while prepare runs it does nothing more', async () => {
    const pending = Promise.withResolvers<Hopped>();
    const held = async (): Promise<Hopped> => pending.promise;
    const w = worldOf({ [PREPARE]: held });
    w.signIn.open(SECOND);
    w.signIn.open(SECOND);
    pending.resolve(PREPARED);
    await flush(20);
    w.signIn.open(SECOND);
    await flush(20);
    expect(w.asked).toEqual([PREPARE, PREPARE]);
    expect(w.built).toHaveLength(1);
    expect(w.opens).toEqual([2]);
  });

  it('a second ask the plugin now refuses says why and closes the open window', async () => {
    const answers: Hopped[] = [PREPARED, json(200, { ok: false, why: 'Its tunnel is not up.' })];
    const w = worldOf({ [PREPARE]: async () => Promise.resolve(answers.shift() ?? PREPARED) });
    w.signIn.open(SECOND);
    await flush(20);
    w.signIn.open(SECOND);
    await flush(20);
    expect(w.windows.shown).toBe(false);
    expect(w.notices).toEqual(['Sign in: second did not open: Its tunnel is not up.']);
  });

  it('S16 R57: identities whose plugin and id join alike keep two partitions and two windows', async () => {
    const one = { plugin: 'a-b', id: 'c', title: 'one' } as const;
    const two = { plugin: 'a', id: 'b-c', title: 'two' } as const;
    const w = worldOf({
      'POST /v1/plugins/a-b/sign-in/c/prepare': PREPARED,
      'POST /v1/plugins/a/sign-in/b-c/prepare': PREPARED,
    });
    w.signIn.open(one);
    await flush(20);
    w.windows.shown = true;
    w.signIn.open(two);
    await flush(20);
    expect(w.built.map((deps) => deps.partition)).toEqual(['ew-sign-in.a-b.c', 'ew-sign-in.a.b-c']);
  });

  it('D-S48-27: the window re-checks through prepare: null while it answers ok, its why once it refuses', async () => {
    const answers: Hopped[] = [
      PREPARED,
      PREPARED,
      json(200, { ok: false, why: 'Its exit is shared.' }),
    ];
    const w = worldOf({ [PREPARE]: async () => Promise.resolve(answers.shift() ?? PREPARED) });
    w.signIn.open(SECOND);
    await flush(20);
    const recheck = w.built[0]?.identity?.recheck;
    expect([await recheck?.(), await recheck?.()]).toEqual([null, 'Its exit is shared.']);
  });

  it('the bus ask of a listed identity opens it; other data or an unlisted identity opens nothing', async () => {
    const w = worldOf({ ...LISTED, 'POST /v1/plugins/acme/sign-in/second/prepare': PREPARED });
    await w.signIn.refresh();
    w.signIn.asked('acme', { identity: 'nobody' });
    w.signIn.asked('acme', { identity: 'second', more: 1 });
    w.signIn.asked('bare', { identity: 'second' });
    await flush(20);
    expect(w.built).toEqual([]);
    w.signIn.asked('acme', { identity: 'second' });
    await flush(20);
    expect(w.built).toHaveLength(1);
    expect(signInKind('acme')).toBe('plugin.acme.sign-in');
  });

  it('listening reads the list at once and at each hello, and a frame of a listed plugin opens its window', async () => {
    const w = worldOf({ ...LISTED, [PREPARE]: PREPARED });
    const hellos: (() => void)[] = [];
    const kinds = new Map<string, (data: JsonObject) => void>();
    w.signIn.listen({
      onReady: (listener) => {
        hellos.push(listener);
        return () => undefined;
      },
      onTelemetry: (kind, listener) => {
        kinds.set(kind, listener);
        return () => undefined;
      },
    });
    await flush(20);
    hellos.forEach((hello) => {
      hello();
    });
    await flush(20);
    expect(w.asked.filter((one) => one === 'GET /v1/plugins')).toHaveLength(2);
    expect([...kinds.keys()]).toEqual(['plugin.acme.sign-in']);
    kinds.get('plugin.acme.sign-in')?.({ identity: 'second' });
    await flush(20);
    expect(w.built).toHaveLength(1);
  });

  it('the save hands the value in the body of the plugin route only, and reads the plugin answer', async () => {
    const VALUE = '0123456789abcdef0123456789abcdef';
    const w = worldOf({
      'POST /v1/plugins/acme/sign-in/second/prepare': PREPARED,
      'POST /v1/plugins/acme/sign-in/second/session': json(200, {
        ok: false,
        why: 'The cookie is home s.',
      }),
    });
    w.signIn.open(SECOND);
    await flush(20);
    const saved = await w.built[0]?.identity?.save(VALUE);
    expect(saved).toEqual({ kind: 'refused', why: 'The cookie is home s.' });
    expect(w.asked.at(-1)).toBe('POST /v1/plugins/acme/sign-in/second/session');
    expect(w.bodies.at(-1)).toBe(JSON.stringify({ value: VALUE }));
    expect([...w.lines, ...w.notices, ...w.asked].join('\n')).not.toContain(VALUE);
  });
});
