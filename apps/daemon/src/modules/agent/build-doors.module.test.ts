// @layer module. S43 R2, R15, R19 to R23, AC10: his characters, a build link and a ladder build, each asked over its route and through
// `agentDoors`, over the daemon's real server, a fake GGG, a fake build site, the recorded ladder and a hand-driven clock. No request leaves.
import { readFixture } from '@exile-workbench/config/testing';
import {
  AgentBuildsQuerySchema,
  LeagueIdSchema,
  parseJson,
  type AgentBuildSiteAnswer,
  type Game,
} from '@exile-workbench/contracts';
import {
  buildsArchiveOf,
  buildsRowsOf,
  createTestStore,
  fullSchemaFolders,
  seedBuilds,
} from '@exile-workbench/store/testing';
import type {
  BuildSiteTransportOptions,
  TradeClientOf,
  TradeTransport,
} from '@exile-workbench/trade';
import { gameHarness } from '@exile-workbench/trade/testing';
import { describe, expect, it, onTestFinished } from 'vitest';
import { z } from 'zod';
import { defineModule, type BaseContext, type ModuleRow } from '../../define-module.ts';
import { testModuleContext } from '../../module-context.testing.ts';
import { world } from '../../start/plugin-context.testing.ts';
import { serveAgent } from './agent.testing.ts';
import { keepingDoors, said, type Said } from './doors-peer.testing.ts';

const membersOf = (file: string): Readonly<Record<string, unknown>> => {
  const read = parseJson(
    readFixture(`packages/contracts/fixtures/agent/${file}`),
    z.record(z.string(), z.unknown()),
    file,
  );
  if (!read.ok) {
    throw new Error(`${file} is no JSON object`);
  }
  return read.value;
};

const LADDER = membersOf('agent-builds.json');
const LEAGUE = LeagueIdSchema.parse(LADDER['league']);
const { characters, items, passives } = z
  .looseObject({ characters: z.unknown(), items: z.unknown(), passives: z.unknown() })
  .parse(membersOf('agent-character.json')['upstream']);
const { code: CODE } = z
  .looseObject({ code: z.string() })
  .parse(membersOf('agent-build-site.json')['response']);

const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);
const json = (value: unknown) => ({
  status: 200,
  headers: {},
  body: bytesOf(JSON.stringify(value)),
});

const halfOf = (path: string): unknown => {
  if (path.includes('get-characters')) {
    return characters;
  }
  return path.includes('get-items') ? items : passives;
};

/** The recorded ladder as the builds module's peer. */
const ladderModule = async () => {
  const t = createTestStore({ folders: fullSchemaFolders(), now: Date.UTC(2026, 11, 9, 12) });
  const rows = buildsRowsOf(LEAGUE, buildsArchiveOf(LADDER['archive']));
  await seedBuilds(t, rows);
  onTestFinished(async () => {
    await t.mono.advanceAsync(0);
    await t.store.close();
  });
  return defineModule({
    name: 'builds',
    dependsOn: [],
    optional: true,
    settings: z.strictObject({}),
    register: async () => Promise.resolve({ provides: { buildsFor: () => t.store.builds } }),
  });
};

type SiteAnswer = Awaited<ReturnType<TradeTransport['send']>>;
type Options = {
  /** What a build site answers; absent = the recorded code. Null = no transport was built. */
  readonly site?: ((signal: AbortSignal) => Promise<SiteAnswer>) | null;
  readonly states?: Readonly<Record<string, ModuleRow['state']>>;
};

const answered = (
  status: number,
  text: string,
  headers: Readonly<Record<string, string>> = {},
): SiteAnswer => ({ ok: true, value: { status, headers, body: bytesOf(text) } });

/** The daemon's store: the meta rows and the archive's lines kept, every character call let through to the fake GGG. */
const memoryStore = () => {
  const meta = new Map<string, string>();
  const lines: { readonly stream: string; readonly line: unknown }[] = [];
  const base = testModuleContext('agent').store;
  const unused = (): never => {
    throw new Error('not used');
  };
  const store: BaseContext['store'] = {
    ...base,
    meta: {
      ...base.meta,
      get: (key) => ({ ok: true, value: meta.get(key) ?? null }),
      putDurable: async (key, value) => {
        meta.set(key, value);
        return Promise.resolve();
      },
    },
    archive: {
      ...base.archive,
      appendLine: async (stream, line) => {
        lines.push({ stream, line });
        return Promise.resolve({ ok: true, value: { file: 'f', offset: 0, length: 1 } });
      },
    },
    agent: {
      searches: { insert: unused, newestAnchor: unused, newestNear: unused, rowsOf: unused },
      characters: {
        insert: async () => Promise.resolve({ ok: true, value: 1 }),
        freshOf: () => ({ ok: true, value: null }),
      },
    },
  };
  return { store, meta, lines };
};

/** A build site: what it was asked and when, and where a redirect to the same and to another id may lead. */
const siteOf = (
  clock: ReturnType<typeof gameHarness>['clock'],
  site: Options['site'] = async () => Promise.resolve(answered(200, CODE)),
) => {
  const asked: { readonly url: string; readonly at: number }[] = [];
  const followed: ReturnType<BuildSiteTransportOptions['follow']>[] = [];
  const buildSite: BaseContext['trade']['buildSite'] =
    site === null
      ? null
      : (host, follow) => ({
          identity: { id: 'own', account: null, exit: 'direct' },
          send: async ({ path }, gone) => {
            asked.push({ url: `https://${host}${path}`, at: clock.mono.now() });
            followed.push(follow(path), follow(`${path}x`));
            return site(gone);
          },
        });
  return { buildSite, asked, followed };
};

const worldOf = async ({ site, states = {} }: Options = {}) => {
  const ggg = gameHarness('poe1', async ({ path }) =>
    Promise.resolve({ ok: true, value: json(halfOf(path)) }),
  );
  const clients: { readonly [G in Game]: TradeClientOf<G> } = {
    poe1: ggg.client,
    poe2: gameHarness('poe2', async () => Promise.reject(new Error('not used'))).client,
  };
  const { clock } = ggg;
  const { buildSite, asked, followed } = siteOf(clock, site);
  const { store, meta, lines } = memoryStore();
  const base = testModuleContext('agent');
  const { agent, kept } = keepingDoors();
  const { app, call } = await serveAgent({
    agent,
    states,
    replace: [await ladderModule()],
    trade: { tradeFor: (game) => clients[game] },
    leagueOf: () => LEAGUE,
    agentContext: {
      store,
      storeFor: () => ({ ok: true, value: store }),
      trade: { ...base.trade, buildSite },
      clock: {
        ...base.clock,
        nowMs: clock.wall.now,
        monoMs: clock.mono.now,
        setTimer: clock.mono.setTimer,
      },
    },
  });
  onTestFinished(async () => app.close());
  const { doors } = kept;
  if (doors === undefined) {
    throw new Error('the agent module provides no agentDoors');
  }
  const route = async (url: string): Promise<Said> => {
    const res = await call({ method: 'GET', url });
    return { status: res.statusCode, retry: res.headers['retry-after'] ?? null, body: res.json() };
  };
  /** The GGG calls of the hour, as GET /v1/status reads them. */
  const callsThisHour = async (): Promise<number> =>
    z
      .looseObject({ agent: z.looseObject({ characterCallsThisHour: z.number() }) })
      .parse((await route('/v1/status')).body).agent.characterCallsThisHour;
  return { doors, kept, route, callsThisHour, ggg, clock, asked, followed, meta, lines };
};

const signal = (): AbortSignal => new AbortController().signal;
const linkUrl = (link: string): string =>
  `/v1/agent/build-site?${new URLSearchParams({ link }).toString()}`;

const LINK = 'https://pobb.in/Example_Id-1';
const CHARACTER = { account: 'Account1#0001', name: 'Character2', maxAgeMinutes: 0 } as const;
const CHARACTER_URL = `/v1/agent/character?account=Account1%230001&name=Character2&maxAgeMinutes=0`;
const LADDER_ASK = AgentBuildsQuerySchema.parse({
  game: 'poe2',
  account: 'Account1#0001',
  name: 'Character3',
  includePob: 'true',
});

describe('a route and the peer', () => {
  it('answer one body and count in one allowance, for a character, a link and a ladder build', async () => {
    const w = await worldOf();

    const byRoute = await w.route(CHARACTER_URL);
    expect(byRoute).toMatchObject({ status: 200, body: { character: { name: 'Character2' } } });
    expect(said(await w.doors.character(CHARACTER, signal()))).toEqual(byRoute);
    expect(await w.callsThisHour()).toBe(4);
    const list = await w.route('/v1/agent/characters?account=Account1%230001&maxAgeMinutes=0');
    expect(list).toMatchObject({ status: 200, body: { characters: [{}, {}, {}] } });
    const { account, maxAgeMinutes } = CHARACTER;
    expect(said(await w.doors.characters({ account, maxAgeMinutes }, signal()))).toEqual(list);
    expect(await w.callsThisHour()).toBe(6);
    // Seven characters of two calls each fill the hour: neither way has a call left.
    for (let n = 0; n < 7; n += 1) {
      expect((await w.doors.character(CHARACTER, signal())).ok).toBe(true);
    }
    const full = await w.route(CHARACTER_URL);
    expect(full).toEqual({
      status: 429,
      retry: '3600',
      body: { ok: false, error: 'agent cap', retryAfterSec: 3600 },
    });
    expect(said(await w.doors.character(CHARACTER, signal()))).toEqual(full);
    expect([await w.callsThisHour(), w.ggg.transport.calls.length]).toEqual([20, 20]);

    const link = await w.route(linkUrl(LINK));
    const build = {
      ok: true,
      site: 'pobbin',
      game: 'poe2',
      id: 'Example_Id-1',
      code: CODE,
      fetchedAt: new Date(w.clock.wall.now()).toISOString(),
    } as const satisfies AgentBuildSiteAnswer;
    expect(link).toEqual({ status: 200, retry: null, body: build });
    const linkByPeer = w.doors.buildSite({ link: LINK }, signal());
    await w.clock.advanceSettled(2000);
    const fetchedAt = new Date(w.clock.wall.now()).toISOString();
    expect(await linkByPeer).toEqual({ ...build, fetchedAt });
    // One line of a host for both ways: the peer waited its 2 s behind the route's request.
    const url = 'https://pobb.in/pob/Example_Id-1';
    expect(w.asked).toEqual([
      { url, at: 0 },
      { url, at: 2000 },
    ]);

    const ladder = await w.route(`/v1/agent/builds${z.string().parse(LADDER['accountRequest'])}`);
    expect(ladder).toEqual({ status: 200, retry: null, body: LADDER['accountResponse'] });
    expect(await w.doors.ladder(LADDER_ASK, signal())).toEqual({ ok: true, answer: ladder.body });
    expect([await w.callsThisHour(), w.asked.length]).toEqual([20, 2]);
  });

  it('answer the same refusal of a link, with its status and its wait, and a wait holds for both', async () => {
    const cases = [
      [answered(404, ''), 404, 'not-found'],
      [answered(403, ''), 403, 'needs-browser'],
      [answered(500, ''), 502, 'site-down'],
      [answered(200, 'hello'), 502, 'not-a-build'],
    ] as const;
    for (const [answer, status, code] of cases) {
      const site = async () => Promise.resolve(answer);
      const byRoute = await (await worldOf({ site })).route(linkUrl(LINK));
      expect(byRoute).toMatchObject({ status, retry: null, body: { ok: false, code } });
      const w = await worldOf({ site });
      expect(await w.doors.buildSite({ link: LINK }, signal())).toEqual(byRoute.body);
    }

    const site = async () => Promise.resolve(answered(429, '', { 'retry-after': '30' }));
    const w = await worldOf({ site });
    const told = await w.doors.buildSite({ link: LINK }, signal());
    expect(told).toMatchObject({ ok: false, code: 'site-wait', retryAfterS: 30 });
    expect(await w.route(linkUrl(LINK))).toEqual({ status: 429, retry: '30', body: told });
    expect([w.asked.length, [...w.meta.keys()]]).toEqual([1, ['build_site_wait:pobb.in']]);
  });

  it('send nothing for a link of no build site, a page of one, or a link past the bounds of the wire', async () => {
    const w = await worldOf();
    for (const [link, status, code] of [
      ['https://example.com/abc', 400, 'link-unknown'],
      ['https://pobb.in/', 403, 'needs-browser'],
    ] as const) {
      const byRoute = await w.route(linkUrl(link));
      expect(byRoute).toMatchObject({ status, body: { ok: false, code } });
      expect(await w.doors.buildSite({ link }, signal())).toEqual(byRoute.body);
    }
    const long = `${LINK}?${'a'.repeat(500)}`;
    const text = 'bad agent build-site: link must be at most 500 characters';
    expect(await w.route(linkUrl(long))).toEqual({
      status: 400,
      retry: null,
      body: { ok: false, error: text },
    });
    expect(await w.doors.buildSite({ link: long }, signal())).toEqual({
      ok: false,
      code: 'link-unknown',
      message: text,
    });
    expect((await w.route('/v1/agent/build-site')).status).toBe(400);
    expect((await w.route(`${linkUrl(LINK)}&game=poe2`)).status).toBe(400);
    expect([w.asked, w.lines]).toEqual([[], []]);
  });

  it('say that links are off and what the user does when no transport was built, and that the ladder is off with its module', async () => {
    const w = await worldOf({ site: null, states: { builds: 'off' } });
    const off = await w.route(linkUrl(LINK));
    expect(off).toMatchObject({ status: 503, body: { ok: false, code: 'off' } });
    const told = await w.doors.buildSite({ link: LINK }, signal());
    expect(told).toEqual(off.body);
    expect(told.ok ? '' : told.message).toContain('The user sets it and restarts the daemon');

    const ladder = await w.route('/v1/agent/builds?game=poe2');
    expect(ladder).toEqual({
      status: 503,
      retry: null,
      body: { ok: false, error: '/v1/agent/builds is not served: builds is off' },
    });
    expect(await w.doors.ladder(LADDER_ASK, signal())).toEqual({
      ok: false,
      answer: { status: 503, headers: {}, body: ladder.body },
    });
  });
});

describe("a plugin's ctx.buildSite (S48 R39, AC41)", () => {
  const linkOf = (w: Awaited<ReturnType<typeof worldOf>>) => {
    const { issued } = world({ buildSite: () => w.doors.buildSite });
    issued.endWindow();
    return async (link: string) => issued.ctx.buildSite?.(link);
  };

  it('answers the code of a link, behind the request of the route in the one line of the host', async () => {
    const w = await worldOf();
    await w.route(linkUrl(LINK));
    const asked = linkOf(w)(LINK);
    await w.clock.advanceSettled(2000);
    expect(await asked).toMatchObject({ ok: true, site: 'pobbin', game: 'poe2', code: CODE });
    expect(w.asked.map(({ at }) => at)).toEqual([0, 2000]);
  });

  it('answers the refusal of the route for a link of no build site, a site that refuses and one that is down', async () => {
    for (const [status, link, code, sent] of [
      [200, 'https://example.com/abc', 'link-unknown', 0],
      [403, LINK, 'needs-browser', 1],
      [500, LINK, 'site-down', 1],
    ] as const) {
      const site = async () => Promise.resolve(answered(status, ''));
      const w = await worldOf({ site });
      const told = await linkOf(w)(link);
      expect(told).toMatchObject({ ok: false, code });
      expect(w.asked).toHaveLength(sent);
      expect((await (await worldOf({ site })).route(linkUrl(link))).body).toEqual(told);
    }
  });
});

describe('a request to a build site', () => {
  it('leaves one line with the site, the id, the status and the size, never the code or the author', async () => {
    const w = await worldOf();
    const link = 'https://pobb.in/u/SomeAuthor/abc';
    expect((await w.doors.buildSite({ link }, signal())).ok).toBe(true);
    expect(w.lines).toEqual([
      {
        stream: 'agent/build-site',
        line: {
          v: 1,
          ts: w.clock.wall.now(),
          door: 'build-site',
          status: 200,
          request: { site: 'pobbin', id: 'abc' },
          answer: { bytes: CODE.length },
          spend: null,
          ms: null,
        },
      },
    ]);
  });

  it('may be redirected to the address of its own id alone', async () => {
    const w = await worldOf();
    await w.doors.buildSite({ link: LINK }, signal());
    expect(w.followed).toEqual([
      { path: '/pob/Example_Id-1', host: 'pobb.in' },
      { path: null, host: 'pobb.in' },
    ]);
  });

  it('ends as off when the caller leaves or the daemon stops, with no answer of the site made up', async () => {
    for (const who of ['caller', 'daemon'] as const) {
      const entered = Promise.withResolvers<undefined>();
      const w = await worldOf({
        site: async (gone) => {
          entered.resolve(undefined);
          return new Promise((resolve) => {
            gone.addEventListener('abort', () => {
              const error = { kind: 'transport', cause: 'aborted', status: null } as const;
              resolve({ ok: false, error: { ...error, detail: 'gone', retryAfterMs: null } });
            });
          });
        },
      });
      const caller = new AbortController();
      const read = w.doors.buildSite({ link: LINK }, caller.signal);
      await entered.promise;
      if (who === 'caller') {
        caller.abort();
      } else {
        await w.kept.stop?.();
      }
      expect(await read, who).toMatchObject({ ok: false, code: 'off' });
      expect(w.lines, who).toMatchObject([{ line: { status: null, answer: { bytes: 0 } } }]);
    }
  });
});
