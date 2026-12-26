// @layer module. AC31: POST /trade/session over the real DPAPI in a temp dataDir, with every log line captured.
// eslint-disable-next-line no-restricted-imports -- the test builds and reads its own temp data folder (S3 R27, AC31)
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createKoffiDpapi, createSessionStore } from '@exile-workbench/trade';
import type { SessionStore } from '@exile-workbench/trade';
import type { FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { createServer } from '../../http/server.ts';
import { registerSessionRoute } from './session-route.ts';

const PORT = 17863;
const TOKEN = 'c3'.repeat(32);
// A canary of the POESESSID's form (32 hex), searched for in every log line.
const VALUE = 'feedface0bad0cafe0123456789abcde';
const FILE = 'poesessid.dpapi';

type Rig = {
  readonly app: FastifyInstance;
  readonly store: SessionStore;
  readonly dir: string;
  readonly logText: () => string;
};

type Answer = { readonly status: number; readonly json: unknown };

describe('session route', () => {
  const dirs: string[] = [];

  afterEach(async () => {
    await Promise.all(dirs.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })));
  });

  const rig = async (): Promise<Rig> => {
    const dir = await mkdtemp(join(tmpdir(), 'ew-session-route-'));
    dirs.push(dir);
    const lines: string[] = [];
    const logger = pino({ level: 'trace' }, { write: (line: string) => lines.push(line) });
    const app = createServer({ port: PORT, token: TOKEN, logger });
    const store = createSessionStore({ dir, dpapi: createKoffiDpapi() });
    await registerSessionRoute(app, { store });
    return { app, store, dir, logText: () => lines.join('') };
  };

  const post = async (
    app: FastifyInstance,
    opts: { readonly payload: string; readonly token: string | null },
  ): Promise<Answer> => {
    const res = await app.inject({
      method: 'POST',
      url: '/trade/session',
      headers: {
        host: `127.0.0.1:${String(PORT)}`,
        'content-type': 'application/json',
        ...(opts.token === null ? {} : { 'x-apt-token': opts.token }),
      },
      payload: opts.payload,
    });
    return { status: res.statusCode, json: res.json() };
  };

  const save = async (app: FastifyInstance, body: unknown): Promise<Answer> =>
    post(app, { payload: JSON.stringify(body), token: TOKEN });

  it('a valid value leaves a poesessid.dpapi that is not the plain value and the source answers it, a value with a semicolon is 400 naming the rule with the old file unchanged, an absent file and one changed byte answer missing, no token is 401, and no log line holds the value', async () => {
    const r = await rig();

    expect(await save(r.app, { poesessid: VALUE })).toEqual({ status: 200, json: { ok: true } });
    const blob = await readFile(join(r.dir, FILE));
    expect(blob.toString('latin1')).not.toContain(VALUE);
    expect(await r.store.source()).toEqual({ ok: true, value: VALUE });

    expect(await save(r.app, { poesessid: `${VALUE};x` })).toEqual({
      status: 400,
      json: { ok: false, rule: 'semicolon' },
    });
    expect(await readFile(join(r.dir, FILE))).toEqual(blob);
    expect(await save(r.app, { poesessid: '' })).toEqual({
      status: 400,
      json: { ok: false, rule: 'empty' },
    });
    // Review W2: not the POESESSID's form is rule format, nothing written; a pasted prefix is taken off.
    expect(await save(r.app, { poesessid: 'feedface0bad' })).toEqual({
      status: 400,
      json: { ok: false, rule: 'format' },
    });
    expect(await readFile(join(r.dir, FILE))).toEqual(blob);

    // Not { poesessid: string }, broken JSON quoting the value, a body over the limit: rule body.
    const body = { status: 400, json: { ok: false, rule: 'body' } };
    expect(await save(r.app, { poesessid: 1 })).toEqual(body);
    expect(await save(r.app, { poesessid: VALUE, extra: 1 })).toEqual(body);
    expect(await post(r.app, { payload: `{"poesessid":"${VALUE}" x}`, token: TOKEN })).toEqual(
      body,
    );
    expect(await save(r.app, { poesessid: VALUE.repeat(100) })).toEqual(body);
    expect(await readFile(join(r.dir, FILE))).toEqual(blob);

    expect(
      (await post(r.app, { payload: JSON.stringify({ poesessid: VALUE }), token: null })).status,
    ).toBe(401);

    const changed = Buffer.from(blob);
    changed[0] = (changed[0] ?? 0) ^ 0x01;
    await writeFile(join(r.dir, FILE), changed);
    expect(await r.store.source()).toEqual({ ok: false, error: 'missing' });
    await rm(join(r.dir, FILE));
    expect(await r.store.source()).toEqual({ ok: false, error: 'missing' });

    expect(await save(r.app, { poesessid: `POESESSID=${VALUE}` })).toEqual({
      status: 200,
      json: { ok: true },
    });
    expect(await r.store.source()).toEqual({ ok: true, value: VALUE });
    const text = r.logText();
    expect(text).toContain('/trade/session');
    expect(text).toContain('semicolon');
    expect(text).not.toContain('feedface0bad');
    await r.app.close();
  });

  it('S16 AC44 (amendment of 09.12.2026, the Configure session field): a web page Origin is 403 and a wrong Host 421 before the body is read, no file is written, and neither the answers nor a log line hold the value', async () => {
    const r = await rig();
    const send = async (headers: Readonly<Record<string, string>>) =>
      r.app.inject({
        method: 'POST',
        url: '/trade/session',
        headers: { 'content-type': 'application/json', 'x-apt-token': TOKEN, ...headers },
        payload: JSON.stringify({ poesessid: VALUE }),
      });
    const evil = await send({ host: `127.0.0.1:${String(PORT)}`, origin: 'http://evil.example' });
    const rebound = await send({ host: `evil.example:${String(PORT)}` });

    expect([evil.statusCode, rebound.statusCode]).toEqual([403, 421]);
    expect(await r.store.source()).toEqual({ ok: false, error: 'missing' });
    expect(`${evil.body}${rebound.body}${r.logText()}`).not.toContain('feedface0bad');
    await r.app.close();
  });
});
