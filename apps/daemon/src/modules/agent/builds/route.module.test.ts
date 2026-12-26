// @layer module. S35 R13-R15 (AC13, AC15): the build doors through the daemon's real server and the agent scope, over a builds
// peer whose PoE2 store holds the builds fixture's archive: every fixture request answers its response, the 400s and the 503s
// in the fixture's words, and an empty league answers what the archive holds without sending anything.
import { readFixture } from '@exile-workbench/config/testing';
import {
  LeagueIdSchema,
  parseJsonText,
  type Game,
  type LeagueId,
} from '@exile-workbench/contracts';
import {
  buildsArchiveOf,
  buildsRowsOf,
  createTestStore,
  fullSchemaFolders,
  seedBuilds,
  type BuildsTestRows,
  type TestStore,
} from '@exile-workbench/store/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineModule } from '../../../define-module.ts';
import { POE1_LEAGUE, serveAgent, type Served } from '../agent.testing.ts';

const NOW = Date.UTC(2026, 11, 9, 12, 0, 0);

const parsed = parseJsonText(readFixture('packages/contracts/fixtures/agent/agent-builds.json'));
if (!parsed.ok) {
  throw new Error(parsed.error);
}
const RAW = z.record(z.string(), z.unknown()).parse(parsed.value);
const FIXTURE = {
  league: LeagueIdSchema.parse(RAW['league']),
  archive: buildsArchiveOf(RAW['archive']),
} as const;
const ErrorsSchema = z.record(
  z.string(),
  z.object({ request: z.string(), status: z.number(), response: z.unknown() }),
);

type World = {
  readonly store: TestStore;
  readonly games: readonly Game[];
  readonly leagueOf: (game: Game) => LeagueId | null;
};

const seeded = async (rows: BuildsTestRows): Promise<TestStore> => {
  const t = createTestStore({ folders: fullSchemaFolders(), now: NOW });
  await seedBuilds(t, rows);
  return t;
};

// A builds peer over the test store for the games whose file opened.
const serveOver = async (world: World): Promise<Served> =>
  serveAgent({
    leagueOf: world.leagueOf,
    replace: [
      defineModule({
        name: 'builds',
        dependsOn: [],
        optional: true,
        settings: z.strictObject({}),
        register: async () =>
          Promise.resolve({
            provides: {
              buildsFor: (game: Game) =>
                world.games.includes(game) ? world.store.store.builds : undefined,
            },
          }),
      }),
    ],
  });

const get = async (served: Served, url: string) => {
  const res = await served.call({ method: 'GET', url });
  return { status: res.statusCode, body: z.unknown().parse(res.json()) };
};

describe('builds list', () => {
  const state: { served?: Served; store?: TestStore } = {};

  beforeAll(async () => {
    const store = await seeded(buildsRowsOf(FIXTURE.league, FIXTURE.archive));
    state.store = store;
    state.served = await serveOver({
      store,
      games: ['poe2'],
      leagueOf: (game) => (game === 'poe2' ? FIXTURE.league : LeagueIdSchema.parse(POE1_LEAGUE)),
    });
  });

  afterAll(async () => {
    await state.served?.app.close();
    await state.store?.mono.advanceAsync(0);
    await state.store?.store.close();
  });

  const served = (): Served => {
    if (state.served === undefined) {
      throw new Error('not served');
    }
    return state.served;
  };

  it("the fixture's query over its rows equals the response, limit 501, minLevel 0 or no game answer the fixture's 400", async () => {
    const pairs = [
      ['request', 'response'],
      ...['pob', 'level', 'page', 'account', 'unchanged', 'usesOldRow', 'empty'].map((k) => [
        `${k}Request`,
        `${k}Response`,
      ]),
    ] as const;
    for (const [ask, answer] of pairs) {
      const request = z.string().parse(RAW[ask]);
      expect({ ask, ...(await get(served(), `/v1/agent/builds${request}`)) }).toEqual({
        ask,
        status: 200,
        body: RAW[answer],
      });
    }
    expect(
      await get(served(), `/v1/agent/builds/summary${z.string().parse(RAW['summaryRequest'])}`),
    ).toEqual({ status: 200, body: RAW['summaryResponse'] });

    for (const [name, e] of Object.entries(ErrorsSchema.parse(RAW['errors']))) {
      expect({ name, ...(await get(served(), `/v1/agent/builds${e.request}`)) }).toEqual({
        name,
        status: e.status,
        body: e.response,
      });
    }
    expect(await get(served(), '/v1/agent/builds?game=poe2&minLevel=0')).toEqual({
      status: 400,
      body: { ok: false, error: 'bad agent builds: minLevel must be an integer 1..100' },
    });
    expect(await get(served(), '/v1/agent/builds/summary')).toEqual({
      status: 400,
      body: { ok: false, error: 'bad agent builds: game is required: poe1 or poe2' },
    });
  });
});

describe('empty league', () => {
  it('no exported run of the league and two of another answer total 0, snapshot null, latestRun the other league newest with its league, an unset PoE1 league answers 503 naming PoE1, and no grant is asked', async () => {
    const other = LeagueIdSchema.parse('Dawn of the Hunt');
    const store = await seeded(buildsRowsOf(other, FIXTURE.archive.slice(0, 2)));
    const served = await serveOver({
      store,
      games: ['poe2', 'poe1'],
      leagueOf: (game) => (game === 'poe2' ? FIXTURE.league : null),
    });

    const list = await get(served, '/v1/agent/builds?game=poe2');
    const summary = await get(served, '/v1/agent/builds/summary?game=poe2');
    const poe1 = await get(served, '/v1/agent/builds?game=poe1');
    await served.app.close();
    await store.mono.advanceAsync(0);
    await store.store.close();

    expect(list).toMatchObject({ status: 200, body: { total: 0, rows: [] } });
    expect(summary).toEqual({
      status: 200,
      body: {
        ok: true,
        game: 'poe2',
        league: FIXTURE.league,
        snapshot: null,
        latestRun: {
          id: 2,
          version: '0.3.1b',
          startedAt: '2026-08-07T07:06:40.000Z',
          endedAt: '2026-08-07T08:06:40.000Z',
          ok: true,
          league: other,
        },
        characters: 0,
        classes: [],
        skills: [],
      },
    });
    expect(poe1).toEqual({
      status: 503,
      body: { ok: false, error: 'no poe1 league configured' },
    });
  });
});
