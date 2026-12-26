// @layer module. S16 AC26: GET /trade2/account over the real S3 client with a fake bank, transport, session and archive, every log line captured.
import { readFixture } from '@exile-workbench/config/testing';
import {
  createTrade2Client,
  type Trade2Client,
  type TransportRequest,
  type TransportResponse,
} from '@exile-workbench/trade';
import type { FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { createServer } from '../../http/server.ts';
import { registerAccountRoute } from './account-route.ts';

const PORT = 17865;
const TOKEN = 'e5'.repeat(32);
const COOKIE = 'fixture-session-value-0123456789';
const PAGE = readFixture('apps/daemon/src/modules/trade/fixtures/my-account.html');

type Grant = Awaited<ReturnType<Parameters<typeof createTrade2Client>[0]['acquire']>>;
type Sent = Awaited<ReturnType<Parameters<typeof createTrade2Client>[0]['transport']['send']>>;

type Rig = {
  readonly app: FastifyInstance;
  readonly families: readonly string[];
  readonly sent: readonly TransportRequest[];
  readonly logText: () => string;
};

type RigOptions = {
  readonly answer?: Sent;
  readonly session?: boolean;
  readonly grant?: Grant;
  readonly noClient?: boolean;
};

const page = (status: number, body: string, headers: Record<string, string> = {}): Sent => {
  const value: TransportResponse = {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
    body: new TextEncoder().encode(body),
  };
  return { ok: true, value };
};

const rig = async (options: RigOptions = {}): Promise<Rig> => {
  const families: string[] = [];
  const sent: TransportRequest[] = [];
  const client: Trade2Client = createTrade2Client({
    acquire: async (req) => {
      families.push(req.family);
      return Promise.resolve(options.grant ?? { kind: 'granted' });
    },
    observe: () => undefined,
    transport: {
      identity: { id: 'own', account: null, exit: 'direct' },
      send: async (req) => {
        sent.push(req);
        return Promise.resolve(options.answer ?? page(200, PAGE));
      },
    },
    session: async () =>
      Promise.resolve(
        options.session === false ? { ok: false, error: 'missing' } : { ok: true, value: COOKIE },
      ),
    appendRecord: async () =>
      Promise.resolve({ ok: true, value: { file: 'archive/x.jsonl', offset: 0, length: 1 } }),
    archiveWritable: async () => Promise.resolve(true),
    clock: {
      mono: { now: () => 1000, setTimer: () => () => undefined },
      wall: { now: () => 1_800_000_000_000 },
    },
    rng: () => 'record-1',
    userAgent: 'ExileWorkbench/0.0.0 (contact: user@example.com)',
    log: { warn: () => undefined },
  });
  const lines: string[] = [];
  const logger = pino({ level: 'trace' }, { write: (line: string) => lines.push(line) });
  const app = createServer({ port: PORT, token: TOKEN, logger });
  await registerAccountRoute(app, {
    client: () => (options.noClient === true ? undefined : client),
    logger,
  });
  return { app, families, sent, logText: () => lines.join('') };
};

const get = async (
  app: FastifyInstance,
  token: string | null = TOKEN,
): Promise<{ readonly status: number; readonly json: unknown }> => {
  const res = await app.inject({
    method: 'GET',
    url: '/trade2/account',
    headers: {
      host: `127.0.0.1:${String(PORT)}`,
      ...(token === null ? {} : { 'x-apt-token': token }),
    },
  });
  return { status: res.statusCode, json: res.json() };
};

const unknownLines = (text: string): number => text.split('trade.account-unknown').length - 1;

describe('GET /trade2/account', () => {
  it('two calls answer the account with one request under trade-data, a 302 or no session answer null with one trade.account-unknown line holding no cookie, no token answers 401', async () => {
    const found = await rig();
    expect(await get(found.app)).toEqual({
      status: 200,
      json: { ok: true, account: 'Exile#1234' },
    });
    expect(await get(found.app)).toEqual({
      status: 200,
      json: { ok: true, account: 'Exile#1234' },
    });
    expect(found.sent).toEqual([{ method: 'GET', path: '/my-account', body: null }]);
    expect(found.families).toEqual(['trade-data']);
    expect((await get(found.app, null)).status).toBe(401);
    await found.app.close();

    const moved = await rig({ answer: page(302, '', { location: '/login' }) });
    expect(await get(moved.app)).toEqual({ status: 200, json: { ok: true, account: null } });
    expect(unknownLines(moved.logText())).toBe(1);
    expect(moved.logText()).toContain('HTTP 302');
    expect(moved.logText()).not.toContain(COOKIE);
    await moved.app.close();

    const noSession = await rig({ session: false });
    expect(await get(noSession.app)).toEqual({ status: 200, json: { ok: true, account: null } });
    expect(noSession.sent).toEqual([]);
    expect(unknownLines(noSession.logText())).toBe(1);
    expect(noSession.logText()).toContain('refused no-session');
    await noSession.app.close();

    // A page with no profile link of the form: null, and the page itself never reaches the log.
    const bare = await rig({ answer: page(200, '<p>secret-page-body</p>') });
    expect(await get(bare.app)).toEqual({ status: 200, json: { ok: true, account: null } });
    expect(bare.logText()).not.toContain('secret-page-body');
    await bare.app.close();

    const off = await rig({ noClient: true });
    expect(await get(off.app)).toEqual({ status: 200, json: { ok: true, account: null } });
    await off.app.close();

    const budget = await rig({ grant: { kind: 'refused', reason: 'gated', retryAfterMs: 4200 } });
    const refused = await get(budget.app);
    expect(refused).toEqual({ status: 429, json: { error: { code: 3, message: 'gated' } } });
    await budget.app.close();
  });
});
