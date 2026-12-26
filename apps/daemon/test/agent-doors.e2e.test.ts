// @layer e2e. M3d Task 10 (S34 AC1 composed, AC26; S35 AC6 composed; CR33): the composed daemon (every registry module,
// both games' game data) over the seeded data folder, a fake GGG and a fake OAuth host: every
// agent door of both games answers, no socket leaves loopback, /v1/status is /status plus the agent part, and the
// cookie and token canaries GGG echoes appear in no answer, no captured line and no file of the data folder.
import { channel, subscribe, unsubscribe } from 'node:diagnostics_channel';
import { EventEmitter } from 'node:events';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFixture } from '@exile-workbench/config/testing';
import {
  AgentCharacterAnswerSchema,
  AgentCharacterPoe2AnswerSchema,
  AgentCharactersAnswerSchema,
  parseJsonText,
  type JsonObject,
} from '@exile-workbench/contracts';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import { ensureAptCoreBundle } from '@exile-workbench/game-data/build-apt';
import { tapeAnswer } from '@exile-workbench/trade/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hurry, isBankPacing } from './hurried-clock.ts';
import { createFsAdapter } from '../src/adapters/fs.ts';
import type { RunOptions } from '../src/compose.ts';
import { MODULES } from '../src/modules.ts';
import { COOKIE_CANARY, seedAgentDoors, TOKEN_CANARY } from './agent-doors-seed.ts';
import { localDaemons, type LocalDaemon } from './local-daemon.ts';
import { POE1_LEAGUE } from './hub-seed-kit.ts';
import { beltText } from './poe2-belt-seed.ts';
import { parsedPair, statusPairOf, statusSides, type StatusPair } from './status-pair.ts';

const GAME_DATA_DIR = fileURLToPath(new URL('../../../packages/game-data/', import.meta.url));
// One composed daemon over both stores and both games' game data, under gate load.
const WORLD_TIMEOUT_MS = 120_000;
const PRICE_TIMEOUT_MS = 60_000;
const LOOPBACK = /^(127(\.\d{1,3}){3}|::1|\[::1\]|localhost|::ffff:127(\.\d{1,3}){3})$/iu;
// A PoE2 search whose type GGG answers with an error echoing the cookie, and a character it answers echoing the bearer.
const ECHO_TYPE = 'Echo Ring';
const ECHO_CHARACTER = 'Character9';
/** Every door's ask of both games (the two echo asks aside): each answers 200 ok. */
const DOORS = [
  'searchPoe1',
  'searchPoe2',
  'fetchPoe1',
  'pricePoe1',
  'pricePoe2',
  'ratesPoe1',
  'ratesPoe2',
  'ninjaPoe1',
  'ninjaPoe2',
  'itemsPoe1',
  'itemsPoe2',
  'buildsPoe1',
  'buildsPoe2',
  'summaryPoe1',
  'summaryPoe2',
  'charactersPoe1',
  'characterPoe1',
  'charactersPoe2',
  'characterPoe2',
  'status',
] as const;

const member = (o: unknown, key: string): unknown =>
  typeof o === 'object' && o !== null ? Reflect.get(o, key) : undefined;

const fixture = (name: string): unknown => {
  const parsed = parseJsonText(readFixture(`packages/contracts/fixtures/agent/${name}`));
  if (!parsed.ok) {
    throw new Error(`${name} is not JSON`);
  }
  return parsed.value;
};

const withoutComment = (o: unknown): Readonly<Record<string, unknown>> =>
  Object.fromEntries(
    Object.entries(typeof o === 'object' && o !== null ? o : {}).filter(([k]) => k !== 'comment'),
  );

const json = (status: number, value: unknown): Response =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });

/** One request the daemon handed its http: where it was going and whether it carried the cookie or the bearer canary. */
type Seen = { readonly host: string; readonly path: string; readonly carried: string };

/** Fake GGG and fake OAuth host behind the daemon's one http: the agent fixtures' upstream bodies by path. */
const fakeUpstream = (seen: Seen[]): RunOptions['http'] => {
  const search = fixture('agent-trade-search.json');
  const poe1 = member(search, 'upstream');
  const poe2 = member(search, 'poe2Upstream');
  const window = member(fixture('agent-character.json'), 'upstream');
  const oauth = member(fixture('agent-character-poe2.json'), 'upstream');
  return async (url, init) => {
    const at = new URL(url);
    const headers = init.headers ?? {};
    const sent = JSON.stringify(headers);
    const carried = [COOKIE_CANARY, TOKEN_CANARY].filter((c) => sent.includes(c)).join(',');
    seen.push({ host: at.hostname, path: at.pathname, carried });
    const body = typeof init.body === 'string' ? init.body : '';
    const path = at.pathname;
    if (path.startsWith('/api/trade2/search/') && body.includes(ECHO_TYPE)) {
      return Promise.resolve(
        json(400, { error: { code: 2, message: `bad ${headers['Cookie'] ?? ''}` } }),
      );
    }
    if (path === `/character/poe2/${ECHO_CHARACTER}`) {
      return Promise.resolve(json(500, { error: `oops ${headers['Authorization'] ?? ''}` }));
    }
    const answers: readonly (readonly [string, unknown])[] = [
      ['/api/trade2/search/', member(poe2, 'search')],
      ['/api/trade2/fetch/', member(poe2, 'fetch')],
      ['/api/trade/search/', member(poe1, 'search')],
      ['/api/trade/fetch/', member(poe1, 'fetch')],
      ['/character-window/get-characters', member(window, 'characters')],
      ['/character-window/get-items', member(window, 'items')],
      ['/character-window/get-passive-skills', member(window, 'passives')],
      ['/character/poe2/', member(oauth, 'character')],
      ['/character/poe2', member(oauth, 'characters')],
    ];
    const found = answers.find(([prefix]) => path.startsWith(prefix));
    if (found !== undefined) {
      return Promise.resolve(json(200, found[1]));
    }
    if (path.startsWith('/api/trade2/data/')) {
      const tape = tapeAnswer('packages/contracts/fixtures/trade2/r1.json');
      return Promise.resolve(
        new Response(tape.body, { status: tape.status, headers: tape.headers }),
      );
    }
    return Promise.resolve(json(404, { error: 'not in the fake' }));
  };
};

const SOCKET_CHANNEL = 'net.client.socket';

/**
 * Every client socket the process creates (net's diagnostics channel), by every target it was aimed at: the host name
 * it looked up and each address it tried, listened for at creation, so a connect that fails is listed too.
 */
const socketWatch = () => {
  const hosts: string[] = [];
  const onSocket = (message: unknown): void => {
    const socket = member(message, 'socket');
    const on = member(socket, 'on');
    if (typeof on === 'function') {
      Reflect.apply(on, socket, [
        'lookup',
        (...args: readonly unknown[]) => {
          hosts.push(String(args[3]));
        },
      ]);
      Reflect.apply(on, socket, [
        'connectionAttempt',
        (ip: unknown) => {
          hosts.push(String(ip));
        },
      ]);
    }
  };
  subscribe(SOCKET_CHANNEL, onSocket);
  return {
    hosts,
    stop: () => {
      unsubscribe(SOCKET_CHANNEL, onSocket);
    },
  };
};

const isJsonObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

type Answer = { readonly status: number; readonly text: string };

type World = {
  readonly answers: ReadonlyMap<string, Answer>;
  readonly statusPair: StatusPair;
  readonly seen: readonly Seen[];
  readonly sockets: readonly string[];
  readonly out: readonly string[];
  readonly files: readonly (readonly [string, Buffer])[];
  readonly dataDir: string;
};

const fsAdapter = createFsAdapter();

/** Every file under `dir` with its bytes. */
const filesUnder = async (dir: string): Promise<(readonly [string, Buffer])[]> => {
  const found: (readonly [string, Buffer])[] = [];
  for (const name of await fsAdapter.listNames(dir)) {
    const path = join(dir, name);
    const kind = await fsAdapter.kind(path);
    if (kind === 'dir') {
      found.push(...(await filesUnder(path)));
    } else if (kind === 'file') {
      found.push([path, Buffer.from(await fsAdapter.readBytes(path))]);
    }
  }
  return found;
};

/** Every door's ask: [key, method, path, body]. */
const asksOf = (): readonly (readonly [string, 'GET' | 'POST', string, unknown])[] => {
  const search = fixture('agent-trade-search.json');
  const character = fixture('agent-character.json');
  const items = fixture('agent-item-filters.json');
  const items2 = fixture('agent-item-filters-poe2.json');
  const poe2Search = withoutComment(member(search, 'poe2Request'));
  const echoQuery = {
    query: { status: { option: 'securable' }, type: ECHO_TYPE },
    sort: { price: 'asc' },
  };
  const account = encodeURIComponent(String(member(member(character, 'listRequest'), 'account')));
  const name = String(member(member(character, 'request'), 'name'));
  return [
    ['searchPoe1', 'POST', '/v1/agent/trade/search', withoutComment(member(search, 'request'))],
    ['searchPoe2', 'POST', '/v1/agent/trade/search', poe2Search],
    ['fetchPoe1', 'POST', '/v1/agent/trade/search', withoutComment(member(search, 'pageRequest'))],
    ['echoSearchPoe2', 'POST', '/v1/agent/trade/search', { ...poe2Search, query: echoQuery }],
    [
      'pricePoe1',
      'POST',
      '/v1/agent/price/item',
      member(member(member(fixture('agent-price-item.json'), 'cases'), 'itemText'), 'requests'),
    ],
    [
      'pricePoe2',
      'POST',
      '/v1/agent/price/item',
      { game: 'poe2', itemText: beltText(), purpose: 'price_build' },
    ],
    ['ratesPoe1', 'GET', '/v1/agent/rates', undefined],
    ['ratesPoe2', 'GET', '/v1/agent/rates?game=poe2', undefined],
    [
      'ninjaPoe1',
      'POST',
      '/v1/agent/ninja/prices',
      withoutComment(member(fixture('agent-ninja-prices.json'), 'request')),
    ],
    [
      'ninjaPoe2',
      'POST',
      '/v1/agent/ninja/prices',
      withoutComment(member(fixture('agent-ninja-prices-poe2.json'), 'request')),
    ],
    [
      'itemsPoe1',
      'POST',
      '/v1/agent/item/filters',
      member(member(member(items, 'cases'), 'advancedOnlyLine'), 'request'),
    ],
    [
      'itemsPoe2',
      'POST',
      '/v1/agent/item/filters',
      member(member(member(items2, 'cases'), 'jewelRare'), 'request'),
    ],
    ['buildsPoe1', 'GET', '/v1/agent/builds?game=poe1', undefined],
    ['buildsPoe2', 'GET', '/v1/agent/builds?game=poe2', undefined],
    ['summaryPoe1', 'GET', '/v1/agent/builds/summary?game=poe1', undefined],
    ['summaryPoe2', 'GET', '/v1/agent/builds/summary?game=poe2', undefined],
    ['charactersPoe1', 'GET', `/v1/agent/characters?account=${account}`, undefined],
    ['characterPoe1', 'GET', `/v1/agent/character?account=${account}&name=${name}`, undefined],
    ['charactersPoe2', 'GET', '/v1/agent/characters?game=poe2', undefined],
    ['characterPoe2', 'GET', '/v1/agent/character?game=poe2&name=Character1', undefined],
    ['echoCharacterPoe2', 'GET', `/v1/agent/character?game=poe2&name=${ECHO_CHARACTER}`, undefined],
    ['status', 'GET', '/v1/status', undefined],
  ];
};

const worldOf = async (daemons: ReturnType<typeof localDaemons>): Promise<World> => {
  const { dataDir } = await seedAgentDoors(daemons.folder);
  const seen: Seen[] = [];
  const watch = socketWatch();
  try {
    const daemon: LocalDaemon = await daemons.start({
      dataDir,
      http: fakeUpstream(seen),
      modules: MODULES,
      gameData: {
        dir: GAME_DATA_DIR,
        bundleUrl: await ensureEe2CoreBundle(),
        aptBundleUrl: await ensureAptCoreBundle(),
      },
    });
    const answers = new Map<string, Answer>();
    for (const [key, method, path, body] of asksOf()) {
      const first: unknown = Array.isArray(body) ? body[0] : body;
      const asked = isJsonObject(first) ? first : undefined;
      try {
        // A PoE1 price walk over the taped trade run outlasts the harness's 15 s default (poe1-price.e2e.test.ts).
        const call = key === 'pricePoe1' ? daemon.callWithin(PRICE_TIMEOUT_MS) : daemon.call;
        answers.set(key, await call(method, path, asked));
      } catch (error) {
        answers.set(key, { status: -1, text: String(error) });
      }
    }
    const statusPair = await statusPairOf(daemon);
    await daemon.stop();
    return {
      answers,
      statusPair,
      seen,
      sockets: watch.hosts,
      out: daemon.out,
      files: await filesUnder(dataDir),
      dataDir,
    };
  } finally {
    watch.stop();
  }
};

// Kept at this level for every module composed in one daemon, and its sockets.
describe('agent doors composed', () => {
  // The bank paces a price walk over the recorded rate limits: those waits pass on a clock 20 times faster.
  beforeAll(() => {
    hurry(isBankPacing);
  });
  const daemons = localDaemons();
  const held: { world?: World } = {};
  const world = (): World => {
    if (held.world === undefined) {
      throw new Error('beforeAll did not build the world');
    }
    return held.world;
  };

  beforeAll(async () => {
    held.world = await worldOf(daemons);
  }, WORLD_TIMEOUT_MS);

  afterAll(daemons.clean);

  const answer = (key: string): { readonly status: number; readonly body: unknown } => {
    const a = world().answers.get(key);
    const parsed = parseJsonText(a?.text ?? '');
    return { status: a?.status ?? 0, body: parsed.ok ? parsed.value : a?.text };
  };

  it('every door of both games answers on the composed daemon over fake GGG and fake OAuth host, and no request leaves the machine', () => {
    const w = world();
    const statuses = Object.fromEntries([...w.answers].map(([key, a]) => [key, a.status]));
    expect(statuses).toEqual({
      ...Object.fromEntries(DOORS.map((key) => [key, 200])),
      echoSearchPoe2: 400,
      echoCharacterPoe2: 502,
    });
    // Every GGG, OAuth and poe.ninja request went to the injected fake; every socket the process opened was loopback.
    expect(w.seen.length).toBeGreaterThan(0);
    expect(w.sockets.length).toBeGreaterThan(0);
    expect(w.sockets.filter((host) => !LOOPBACK.test(host))).toEqual([]);
  });

  it('the socket watch lists a target whose connect failed (positive control: a socket published at creation, its lookup failing)', () => {
    const watch = socketWatch();
    // The test network guard refuses a real non-loopback connect: the control publishes the socket net would.
    const socket = new EventEmitter();
    channel(SOCKET_CHANNEL).publish({ socket });
    socket.emit('lookup', new Error('offline'), '', 4, 'trade.example.invalid');
    socket.emit('connectionAttempt', '192.0.2.1', 443, 4);
    watch.stop();
    expect(watch.hosts).toEqual(['trade.example.invalid', '192.0.2.1']);
  });

  it.each(DOORS)('%s answers 200 ok', (key) => {
    expect(answer(key)).toMatchObject({ status: 200, body: { ok: true } });
  });

  it('/status equals its snapshot but for agent', () => {
    // The last pair statusPairOf read: clocks masked, a store refresh between its two reads retried away.
    const { v1, status } = parsedPair(world().statusPair);
    const [left, right] = statusSides(v1, status);
    expect(left).toEqual(right);
    const { league } = v1.config;
    expect(league).toBe(POE1_LEAGUE);
    expect(v1.agent).toMatchObject({ cap: null, fetchCap: null, characterCap: 20 });
    expect(v1.agent.searchesThisHour).toBeGreaterThan(0);
    expect(v1.agent.characterCallsThisHour).toBeGreaterThan(0);
  });

  it("the character doors answer under their strict schemas with the fixtures' characters, items and passives (S35 AC6)", () => {
    const poe1 = fixture('agent-character.json');
    const poe2 = fixture('agent-character-poe2.json');
    const one = AgentCharacterAnswerSchema.parse(answer('characterPoe1').body);
    const two = AgentCharacterPoe2AnswerSchema.parse(answer('characterPoe2').body);
    AgentCharactersAnswerSchema.parse(answer('charactersPoe1').body);
    AgentCharactersAnswerSchema.parse(answer('charactersPoe2').body);
    expect([one.character, one.items, one.passives]).toEqual(
      ['character', 'items', 'passives'].map((k) => member(member(poe1, 'response'), k)),
    );
    expect([two.character, two.items, two.body]).toEqual([
      member(member(poe2, 'response'), 'character'),
      member(member(poe2, 'response'), 'items'),
      member(member(poe2, 'upstream'), 'character'),
    ]);
  });

  it('the cookie and token canaries GGG echoes appear in no answer, no captured log line and no file of the data folder', () => {
    const w = world();
    // The control: both canaries were held and sent, and GGG echoed each into a refusal.
    expect(new Set(w.seen.map((s) => s.carried).filter((c) => c !== ''))).toEqual(
      new Set([COOKIE_CANARY, TOKEN_CANARY]),
    );
    const texts = [
      ...[...w.answers.values()].map((a) => a.text),
      w.statusPair.v1.text,
      w.statusPair.plain.text,
      ...w.out,
    ];
    const holding = (canary: string): string[] =>
      w.files
        .filter(([, bytes]) => bytes.includes(canary))
        .map(([file]) => relative(w.dataDir, file).replaceAll('\\', '/'));
    expect(texts.filter((t) => t.includes(COOKIE_CANARY) || t.includes(TOKEN_CANARY))).toEqual([]);
    // No file of the data folder holds either canary: the trade client's raw record is scrubbed too (CR32).
    expect([...holding(TOKEN_CANARY), ...holding(COOKIE_CANARY)]).toEqual([]);
    expect(w.files.length).toBeGreaterThan(0);
  });
});
