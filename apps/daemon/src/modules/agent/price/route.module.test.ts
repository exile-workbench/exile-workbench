// @layer module. S34 R18-R21, AC18, AC20, AC21: POST /v1/agent/price/item through the agent scope and the root's
// guards over a stand-in price ask: the answers parse under their game's schema, the refusals answer the fixtures' bytes.
import { readFixture } from '@exile-workbench/config/testing';
import {
  AgentPriceItemAnswerPoe1Schema,
  AgentPriceItemAnswerSchema,
  LeagueIdSchema,
  MAX_ITEM_TEXT_LENGTH,
  parseJson,
  type Game,
  type PriceRefusal,
} from '@exile-workbench/contracts';
import {
  createHourCounter,
  type AgentArchiveLine,
  type AgentPriceDeps,
} from '@exile-workbench/trade';
import { pino } from 'pino';
import { describe, expect, it, onTestFinished } from 'vitest';
import { z } from 'zod';
import { createServer } from '../../../http/server.ts';
import { basePeers, testModuleContext } from '../../../module-context.testing.ts';
import { HOST, TOKEN } from '../agent.testing.ts';
import { ringAnswer } from '../doors-peer.testing.ts';
import { registerAgentScope } from '../plugin.ts';
import { registerPriceRoute, type PriceRouteDeps } from './route.ts';

const URL = '/v1/agent/price/item';
// The test kit's HOST names this port.
const PORT = 17_861;
const LEAGUE = LeagueIdSchema.parse('Dawn');

const ErrorsSchema = z.record(
  z.string(),
  z.looseObject({
    request: z.record(z.string(), z.unknown()).optional(),
    status: z.number(),
    body: z.looseObject({ error: z.string() }).optional(),
    response: z.looseObject({ error: z.string() }).optional(),
  }),
);
const FixtureSchema = z.looseObject({ errors: ErrorsSchema });

const errorsOf = (file: string) => {
  const parsed = parseJson(
    readFixture(`packages/contracts/fixtures/agent/${file}`),
    FixtureSchema,
    file,
  );
  if (!parsed.ok) {
    throw new Error(`${file} does not parse`);
  }
  return parsed.value.errors;
};

const answerOf = (game: Game) => ringAnswer(game, LEAGUE);

type AgentPriceRan = Awaited<ReturnType<AgentPriceDeps['ask']>>;
type Ask = (game: Game) => AgentPriceRan;

/** The root server and the agent scope with the price route over `ask`; the price module ready. */
const serve = async (o: { readonly ask: Ask; readonly leagues?: Partial<Record<Game, null>> }) => {
  const app = createServer({ port: PORT, token: TOKEN, logger: pino({ level: 'silent' }) });
  onTestFinished(async () => {
    await app.close();
  });
  const asked: Game[] = [];
  const counter = () => createHourCounter({ windowMs: 3_600_000, max: 10_000, now: () => 0 });
  const lines: AgentArchiveLine[] = [];
  const deps: PriceRouteDeps = {
    monotonic: () => 0,
    setTimer: () => () => undefined,
    nowMs: () => 0,
    archive: (line) => {
      lines.push(line);
    },
  };
  const agentPrice: AgentPriceDeps['ask'] = async (ask) => {
    asked.push(ask.game);
    return Promise.resolve(o.ask(ask.game));
  };
  await registerAgentScope(
    app,
    {
      searches: counter(),
      fetches: counter(),
      leagueOf: (game) => (o.leagues?.[game] === null ? null : LEAGUE),
      peers: { ...basePeers(), agentPrice },
      // The price door reads none of these four (search's and item filters' parts).
      storeFor: (game) => ({ ok: false, error: { code: 'store.unavailable', game } }),
      gameDataOf: () => ({ ok: false, error: 'not read by the price door' }),
      archive: () => undefined,
      clock: testModuleContext('agent').clock,
      sessionSecrets: async () => Promise.resolve([]),
      view: () => ({
        version: '0.1.0',
        revision: 'test',
        port: PORT,
        uptimeMs: 0,
        ready: true,
        store: null,
        modules: [{ name: 'price', state: 'ready', error: null }],
      }),
      logger: { error: () => undefined },
      signal: new AbortController().signal,
    },
    (scoped) => {
      registerPriceRoute(scoped, deps);
    },
  );
  await app.ready();
  const post = async (payload: unknown) =>
    app.inject({
      method: 'POST',
      url: URL,
      headers: { host: HOST, 'x-apt-token': TOKEN, 'content-type': 'application/json' },
      payload: JSON.stringify(payload),
    });
  return { post, asked, lines };
};

const ok =
  (): Ask =>
  (game): AgentPriceRan => ({ ok: true, value: answerOf(game) });

const refused =
  (r: Omit<PriceRefusal, 'ok'>): Ask =>
  (): AgentPriceRan => ({ ok: false, error: { ok: false, ...r } });

describe('price archive line (S34 R8)', () => {
  it('a call the door runs hands the module archive exactly one agent/price line of its game and status, a body the scope refuses before the door hands none', async () => {
    const served = await serve({ ask: ok() });
    await served.post({ itemText: 'x', purpose: 'p', game: 'poe2' });
    await served.post({ itemText: 'x', purpose: 'p', unknown: 1 });
    expect(served.lines.map((l) => [l.stream, l.game, l.line.status])).toEqual([
      ['agent/price', 'poe2', 200],
    ]);
  });
});

describe('price answers', () => {
  it('a PoE2 and a PoE1 ask on recorded fixtures parse under their schemas with every R20 member, PoE2 with game rates ratesFrom passed through, PoE1 with no game', async () => {
    const served = await serve({ ask: ok() });
    const two = await served.post({ itemText: 'x', purpose: 'p', game: 'poe2' });
    const one = await served.post({ itemText: 'x', purpose: 'p' });
    expect([two.statusCode, one.statusCode]).toEqual([200, 200]);
    const twoBody = AgentPriceItemAnswerSchema.parse(two.json());
    const oneBody = AgentPriceItemAnswerPoe1Schema.parse(one.json());
    const run = answerOf('poe2');
    expect([twoBody.game, twoBody.rates, twoBody.ratesFrom]).toEqual([
      'poe2',
      run.rates,
      run.ratesFrom,
    ]);
    expect(Object.keys(oneBody)).not.toContain('game');
    expect(served.asked).toEqual(['poe2', 'poe1']);
  });
});

describe('PoE1 item json', () => {
  it('a GGG item object the JSON does not refuse answers D46 400 unpriced, and item with itemText answers 400', async () => {
    const served = await serve({ ask: ok() });
    const item = {
      frameType: 2,
      identified: true,
      explicitMods: [{ description: '+54 to Dexterity' }],
    };
    const unpriced = await served.post({ item, purpose: 'p' });
    expect([unpriced.statusCode, unpriced.json()]).toEqual([
      400,
      {
        ok: false,
        error:
          'bad agent price: the item form is not priced by this build: send itemText (Advanced Mod Descriptions)',
      },
    ]);
    const both = await served.post({ item, itemText: 'x', purpose: 'p' });
    expect(both.statusCode).toBe(400);
    expect(served.asked).toEqual([]);
  });
});

describe('item text bound (TS-MOD-26)', () => {
  it('an itemText one character over MAX_ITEM_TEXT_LENGTH answers 400 naming the field and the limit, and the ask never runs', async () => {
    const served = await serve({ ask: ok() });
    const long = await served.post({
      itemText: 'x'.repeat(MAX_ITEM_TEXT_LENGTH + 1),
      purpose: 'p',
      game: 'poe2',
    });
    expect([long.statusCode, long.json()]).toEqual([
      400,
      {
        ok: false,
        error: `bad agent price: itemText is longer than ${String(MAX_ITEM_TEXT_LENGTH)} characters`,
      },
    ]);
    expect(served.asked).toEqual([]);
  });
});

describe('price refusals', () => {
  it('each errors entry of agent-price-item.json the door answers alone answers its status and text byte for byte, with no route or game prefix', async () => {
    const served = await serve({ ask: ok() });
    for (const name of [
      'notRare',
      'veiled',
      'unidentified',
      'synthesised',
      'badItemJson',
      'unknownMember',
      'league',
      'bothForms',
      'neitherForm',
    ]) {
      const entry = errorsOf('agent-price-item.json')[name];
      const answer = await served.post(entry?.request);
      expect([name, answer.statusCode, answer.json()]).toEqual([name, entry?.status, entry?.body]);
    }
    expect(served.asked).toEqual([]);
  });

  it('the PoE2 entries the door and the price module decide answer their bytes, and a refused run that sent 2 searches carries spend', async () => {
    const poe2 = errorsOf('agent-price-item-poe2.json');
    const expectEntry = async (name: string, ask: Ask, leagues?: Partial<Record<Game, null>>) => {
      const entry = poe2[name];
      const served = await serve({ ask, ...(leagues === undefined ? {} : { leagues }) });
      const answer = await served.post({ itemText: 'x', purpose: 'p', game: 'poe2' });
      expect([name, answer.statusCode, answer.json()]).toEqual([
        name,
        entry?.status,
        entry?.response,
      ]);
    };
    await expectEntry('noLeague', ok(), { poe2: null });
    await expectEntry(
      'storeUnavailable',
      refused({ reason: 'store-unavailable', error: 'connection refused' }),
    );
    await expectEntry(
      'unmappedLine',
      refused({
        reason: 'unmapped-lines',
        error: 'unmapped lines: explicit line: 12% increased Projectile Range',
      }),
    );
    const served = await serve({
      ask: refused({
        reason: 'rate-limited',
        error: 'x',
        retryAfterSec: 60,
        spend: { searches: 2, fetches: 0 },
      }),
    });
    const paid = await served.post({ itemText: 'x', purpose: 'p' });
    expect([paid.statusCode, paid.headers['retry-after'], paid.json()]).toEqual([
      429,
      '60',
      { ok: false, error: 'rate limited', retryAfterSec: 60, spend: { searches: 2, fetches: 0 } },
    ]);
  });
});
