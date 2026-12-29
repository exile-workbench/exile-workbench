// @layer module. GET /bank/identities with no local module and with two, over a real bank and the real trade context.
import { BankIdentitiesAnswerSchema, parseJson } from '@exile-workbench/contracts';
import { createBank, type TradeTransport } from '@exile-workbench/trade';
import type { FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import type { TradeContext } from '../../define-module.ts';
import { createServer } from '../../http/server.ts';
import { createTradeContext } from '../../trade-context.ts';
import { identitiesAnswer } from './route-logic.ts';
import { registerBankIdentitiesRoute } from './routes.ts';

const PORT = 17_862;
const TOKEN = 'b2'.repeat(32);
/** Held by the fake transports only: no answer may show them. */
const COOKIE = 'own0session0value';
const CONTACT = 'user@example.com';
const EXIT_ADDRESS = '192.0.2.7';

const transport = (
  id: string,
  exit: 'direct' | 'proxied',
  account: string,
): TradeTransport & {
  readonly cookie: string;
} => ({
  identity: { id, account, exit },
  cookie: `${COOKIE} ${CONTACT} ${EXIT_ADDRESS}`,
  send: async () =>
    Promise.resolve({ ok: true, value: { status: 200, headers: {}, body: new Uint8Array() } }),
});

const rigOf = async (
  local: Parameters<typeof createTradeContext>[0]['local'],
  rows: ReturnType<NonNullable<TradeContext['local']>['rows']>,
) => {
  const trade = createTradeContext({
    transports: [transport('own', 'direct', 'home#1')],
    ninja: null,
    ...(local === undefined ? {} : { local }),
  });
  const context: TradeContext = {
    ...trade,
    session: null,
    ownError: null,
    local: { ...trade.local, rows: () => rows },
  };
  const [first, ...rest] = context.transports.map((t) => t.identity);
  if (first === undefined) {
    throw new Error('no default identity');
  }
  const identities = [first, ...rest] as const;
  const bank = await createBank({
    identities,
    mono: { now: () => 0, setTimer: () => () => undefined },
    wall: { now: () => 1_800_000_000_000 },
    log: { info: () => undefined, warn: () => undefined },
    persistence: {
      load: async () => Promise.resolve(),
      unread: () => false,
      settle: async () => Promise.resolve(0),
      saveOn: async () => Promise.resolve(),
      health: () => ({ consecutiveFailures: 0, lastStoredMs: null }),
      stop: () => undefined,
    },
    backgroundEnabled: () => true,
  });
  const app = createServer({ port: PORT, token: TOKEN, logger: pino({ level: 'silent' }) });
  registerBankIdentitiesRoute(app, {
    identities: () => identitiesAnswer({ identities, trade: context, statusOf: bank.statusOf }),
  });
  return { app, bank };
};

const get = async (app: FastifyInstance, token: string | null) =>
  app.inject({
    method: 'GET',
    url: '/bank/identities',
    headers: {
      host: `127.0.0.1:${String(PORT)}`,
      ...(token === null ? {} : { 'x-apt-token': token }),
    },
  });

const answerOf = async (app: FastifyInstance) => {
  const res = await get(app, TOKEN);
  expect(res.statusCode).toBe(200);
  const parsed = parseJson(res.body, BankIdentitiesAnswerSchema, 'BankIdentitiesAnswer');
  if (!parsed.ok) {
    throw new Error('the answer is not the strict shape');
  }
  return { answer: parsed.value, body: res.body };
};

describe('GET /bank/identities', () => {
  const open: FastifyInstance[] = [];
  afterEach(async () => {
    await Promise.all(open.splice(0).map(async (app) => app.close()));
  });

  it('with no local module it lists no module and one identity own with module null and the token is required', async () => {
    const r = await rigOf(undefined, []);
    open.push(r.app);

    const { answer } = await answerOf(r.app);
    expect(answer.modules).toEqual([]);
    expect(answer.identities.map((i) => [i.id, i.exit, i.module, i.verdict])).toEqual([
      ['own', 'direct', null, null],
    ]);
    expect(answer.identities[0]?.bank).toEqual(r.bank.statusOf('own'));
    expect((await get(r.app, null)).statusCode).toBe(401);
  });

  it('with a-1 and a-2 it lists own a-1 a-2 in order with the module name, no verdict and its own bank status, and no cookie, contact or exit address appears in the body', async () => {
    const r = await rigOf(
      [
        {
          module: 'fixture-module',
          transports: [
            { ...transport('a-1', 'proxied', 'x#1'), ready: () => true },
            { ...transport('a-2', 'proxied', 'y#2'), ready: () => false },
          ],
        },
      ],
      [{ name: 'fixture-module', state: 'ready', error: null, identities: 2 }],
    );
    open.push(r.app);
    r.bank.observe({
      identity: 'a-1',
      family: 'search',
      spender: 'outside',
      status: 429,
      headers: { 'Retry-After': '60' },
    });

    const { answer, body } = await answerOf(r.app);
    expect(answer.modules).toEqual([
      { name: 'fixture-module', state: 'ready', error: null, identities: 2 },
    ]);
    expect(answer.identities.map((i) => [i.id, i.exit, i.module, i.verdict])).toEqual([
      ['own', 'direct', null, null],
      ['a-1', 'proxied', 'fixture-module', null],
      ['a-2', 'proxied', 'fixture-module', null],
    ]);
    expect(answer.identities.map((i) => i.bank)).toEqual(
      ['own', 'a-1', 'a-2'].map((id) => r.bank.statusOf(id)),
    );
    expect(answer.identities[1]?.bank).not.toEqual(answer.identities[2]?.bank);
    // Only the one that says it cannot send now is marked.
    expect(answer.identities.map((i) => i.ready)).toEqual([undefined, undefined, false]);
    for (const hidden of [COOKIE, CONTACT, EXIT_ADDRESS, 'home#1', 'x#1', 'y#2']) {
      expect(body).not.toContain(hidden);
    }
  });
});
