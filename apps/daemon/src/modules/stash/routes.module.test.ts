// @layer module (createServer's guards and inject over a real store). S29 R15, AC12: the /stash routes.
import { LeagueIdSchema, StashTabsAnswerSchema } from '@exile-workbench/contracts';
import type { StashItemRow, StashStore } from '@exile-workbench/store';
import { createTestStore, type TestStore } from '@exile-workbench/store/testing';
import type { FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { createServer } from '../../http/server.ts';
import { migrationFolders } from '../../migration-folders.ts';
import { settleStore } from '../../store-drive.testing.ts';
import { registerStashRoutes, type StashRouteDeps } from './routes.ts';

const PORT = 17862;
const TOKEN = 'c3'.repeat(32);
const HOST = { host: `127.0.0.1:${String(PORT)}` } as const;
const AUTH = { ...HOST, 'x-apt-token': TOKEN } as const;
const TAB = { a: 'a'.repeat(64), b: 'b'.repeat(64) } as const;

const league = () => LeagueIdSchema.parse('Mercenaries');

const itemRow = (itemId: string, unitChaos: number | null): Omit<StashItemRow, 'tabId'> => ({
  itemId,
  typeLine: 'Chaos Orb',
  baseType: 'Chaos Orb',
  name: '',
  frameType: 5,
  stackSize: 2,
  ilvl: null,
  unitChaos,
  matchKind: unitChaos === null ? 'none' : 'exact',
});

const tabDraft = (id: string, tabIndex: number, type: string) => ({
  id,
  name: `tab ${String(tabIndex)}`,
  type,
  tabIndex,
  colour: '#ff0000',
});

const tabRow = (id: string, tabIndex: number, type: string) => ({
  ...tabDraft(id, tabIndex, type),
  tracked: type !== 'NormalStash',
  firstSeenAtMs: 1000,
  lastSeenAtMs: 1000,
});

/** Two tabs, a complete snapshot of three items and a newer one cut by a 429. */
const plant = async (stash: StashStore): Promise<void> => {
  await stash.upsertTabs(
    league(),
    [tabDraft(TAB.a, 0, 'CurrencyStash'), tabDraft(TAB.b, 1, 'NormalStash')],
    1000,
  );
  await stash.openSnapshot(league(), 2000);
  await stash.writeTabItems(1, TAB.a, [itemRow('i1', 1), itemRow('i2', null)]);
  await stash.writeTabItems(1, TAB.b, [itemRow('i0', 1)]);
  await stash.closeSnapshot(1, {
    complete: true,
    totalChaos: 4,
    divineChaos: 200,
    tabsWalked: 2,
    closedAtMs: 2500,
    passAtMs: 2400,
    itemCounts: { priced: 2, total: 3 },
  });
  await stash.openSnapshot(league(), 3000);
  await stash.closeSnapshot(2, {
    complete: false,
    error: 'trade-error 429 rate-limited',
    tabsWalked: 1,
    closedAtMs: 3500,
    passAtMs: null,
  });
};

const SNAPSHOT_1 = {
  id: 1,
  takenAtMs: 2000,
  closedAtMs: 2500,
  passAtMs: 2400,
  complete: true,
  totalChaos: 4,
  divineChaos: 200,
  tabsWalked: 2,
  error: null,
  itemCounts: { priced: 2, total: 3 },
} as const;
const SNAPSHOT_2 = {
  id: 2,
  takenAtMs: 3000,
  closedAtMs: 3500,
  passAtMs: null,
  complete: false,
  totalChaos: null,
  divineChaos: null,
  tabsWalked: 1,
  error: 'trade-error 429 rate-limited',
} as const;

type Opened = { readonly test: TestStore; readonly app: FastifyInstance };

/** The app over a planted store, each `setTracked` settled and its answer kept. */
type Wrap = (store: StashStore) => StashStore;
const appOf = async (
  opened: Opened[],
  over: Partial<StashRouteDeps> = {},
  wrap: Wrap = (store) => store,
) => {
  const test = createTestStore({ folders: migrationFolders() });
  const { stash } = test.store;
  await settleStore(test.mono, plant(stash));
  const changes: Awaited<ReturnType<StashStore['setTracked']>>[] = [];
  const setTracked: StashStore['setTracked'] = async (of, id, tracked) => {
    const change = await settleStore(test.mono, stash.setTracked(of, id, tracked));
    changes.push(change);
    return change;
  };
  const app = createServer({ port: PORT, token: TOKEN, logger: pino({ level: 'silent' }) });
  await registerStashRoutes(app, {
    store: () => ({ ok: true, value: wrap({ ...stash, setTracked }) }),
    league,
    ...over,
  });
  await app.ready();
  opened.push({ test, app });
  const get = async (url: string) => {
    const res = await app.inject({ method: 'GET', url, headers: AUTH });
    return { status: res.statusCode, body: res.json<unknown>() };
  };
  const put = async (url: string, payload: object) => {
    const res = await app.inject({ method: 'PUT', url, headers: AUTH, payload });
    return { status: res.statusCode, body: res.json<unknown>() };
  };
  return { app, stash, changes, get, put };
};

const closeAll = async (opened: Opened[]): Promise<void> => {
  await Promise.all(
    opened.splice(0).map(async ({ test, app }) => {
      await app.close();
      await test.store.close();
    }),
  );
};

describe('stash routes', () => {
  const opened: Opened[] = [];
  afterEach(async () => closeAll(opened));

  it('with the token the four routes answer the planted rows newest first in their pages, without the token 401, PUT tracked false twice answers one change and the same body, and game poe2 answers 404 no PoE2 stash', async () => {
    const { app, changes, get, put } = await appOf(opened);
    const tabs = [tabRow(TAB.a, 0, 'CurrencyStash'), tabRow(TAB.b, 1, 'NormalStash')];
    expect(await get('/stash/tabs')).toEqual({
      status: 200,
      body: { league: 'Mercenaries', tabs },
    });
    expect((await get('/stash/tabs?league=Standard')).body).toEqual({
      league: 'Standard',
      tabs: [],
    });

    const list = '/stash/snapshots?league=Mercenaries&game=poe1&limit=1';
    expect((await get(list)).body).toEqual({
      league: 'Mercenaries',
      snapshots: [SNAPSHOT_2],
      next: 2,
    });
    expect((await get(`${list}&before=2`)).body).toMatchObject({
      snapshots: [SNAPSHOT_1],
      next: 1,
    });
    expect((await get(`${list}&before=1`)).body).toMatchObject({ snapshots: [], next: null });

    expect((await get('/stash/snapshots/1?limit=2')).body).toEqual({
      id: 1,
      items: [
        { ...itemRow('i1', 1), tabId: TAB.a },
        { ...itemRow('i2', null), tabId: TAB.a },
      ],
      next: `${TAB.a}/i2`,
    });
    expect((await get(`/stash/snapshots/1?limit=2&after=${TAB.a}/i2`)).body).toEqual({
      id: 1,
      items: [{ ...itemRow('i0', 1), tabId: TAB.b }],
      next: null,
    });

    const urls = [
      ['GET', '/stash/tabs'],
      ['PUT', `/stash/tabs/${TAB.a}`],
      ['GET', '/stash/snapshots'],
      ['GET', '/stash/snapshots/1'],
    ] as const;
    for (const [method, url] of urls) {
      const payload = method === 'PUT' ? { payload: { tracked: false } } : {};
      const noToken = await app.inject({ method, url, headers: HOST, ...payload });
      expect([url, noToken.statusCode]).toEqual([url, 401]);
      const poe2 = await app.inject({ method, url: `${url}?game=poe2`, headers: AUTH, ...payload });
      expect([poe2.statusCode, poe2.json()]).toEqual([
        404,
        { code: 'not_found', message: 'no PoE2 stash' },
      ]);
    }

    const first = await put(`/stash/tabs/${TAB.a}`, { tracked: false });
    const second = await put(`/stash/tabs/${TAB.a}`, { tracked: false });
    expect(first).toMatchObject({
      status: 200,
      body: { tabs: [{ id: TAB.a, tracked: false }, { tracked: false }] },
    });
    expect(second).toEqual(first);
    expect(changes).toEqual([
      { ok: true, value: 'changed' },
      { ok: true, value: 'same' },
    ]);
    // TS-MOD-25: both tab routes take a limit, the first tabs in their order; 1000 is the cap.
    expect((await get('/stash/tabs?limit=1')).body).toMatchObject({
      tabs: [{ id: TAB.a }],
      truncated: true,
    });
    expect((await put(`/stash/tabs/${TAB.a}?limit=1`, { tracked: false })).body).toMatchObject({
      tabs: [{ id: TAB.a }],
    });
    expect((await get('/stash/tabs?limit=1000')).body).toMatchObject({
      tabs: [{ id: TAB.a }, { id: TAB.b }],
    });
  });
});

describe('stash tabs past the cap (TS-MOD-25)', () => {
  const opened: Opened[] = [];
  afterEach(async () => closeAll(opened));

  it('1001 tabs answer the first 1000 with truncated true, and a PUT on the 1001st answers it in its list, so the Hub can adopt the write', async () => {
    const filler = Array.from({ length: 1000 }, (_, at) =>
      tabRow(at.toString(16).padStart(64, '0'), at, 'NormalStash'),
    );
    const many: Wrap = (store) => ({
      ...store,
      tabs: (of) => {
        const real = store.tabs(of);
        return real.ok
          ? { ok: true, value: [...filler, ...real.value.filter((t) => t.id === TAB.b)] }
          : real;
      },
    });
    const { get, put } = await appOf(opened, {}, many);

    const all = await get('/stash/tabs');
    expect(all.status).toBe(200);
    expect(all.body).toMatchObject({ truncated: true });
    expect(JSON.stringify(all.body).includes(TAB.b)).toBe(false);
    const written = await put(`/stash/tabs/${TAB.b}`, { tracked: true });
    expect(written.status).toBe(200);
    expect(written.body).toMatchObject({ truncated: true });
    const { tabs } = StashTabsAnswerSchema.parse(written.body);
    expect([tabs.length, tabs.find((t) => t.id === TAB.b)?.tracked]).toEqual([1000, true]);
  });
});

describe('stash routes of a pruned snapshot', () => {
  const opened: Opened[] = [];
  afterEach(async () => closeAll(opened));

  it('S29 R16: answers no items and itemsPruned from the first deleted batch on, its header and the other snapshots unchanged', async () => {
    const { stash, get } = await appOf(opened);
    const list = await get('/stash/snapshots');
    const mono = opened.at(-1)?.test.mono;
    if (mono === undefined) {
      throw new Error('no store');
    }
    await settleStore(mono, stash.pruneItems(1, 9000, 1));
    expect(await get('/stash/snapshots/1')).toEqual({
      status: 200,
      body: { id: 1, items: [], next: null, itemsPruned: true },
    });
    expect((await get(`/stash/snapshots/1?limit=1&after=${TAB.a}/i1`)).body).toEqual({
      id: 1,
      items: [],
      next: null,
      itemsPruned: true,
    });
    expect((await get('/stash/snapshots/2')).body).toEqual({ id: 2, items: [], next: null });
    expect(await get('/stash/snapshots')).toEqual(list);
  });
});

describe('stash routes refusals', () => {
  const opened: Opened[] = [];
  afterEach(async () => closeAll(opened));

  it('an unknown tab answers 404, a bad body, limit, game, cursor, league or member 400', async () => {
    const { get, put } = await appOf(opened);
    expect(await put('/stash/tabs/none', { tracked: true })).toEqual({
      status: 404,
      body: { code: 'not_found', message: 'no such stash tab' },
    });
    const bodies = [{ tracked: 'yes' }, {}, { tracked: true, name: 'x' }];
    for (const body of bodies) {
      expect((await put(`/stash/tabs/${TAB.a}`, body)).status).toBe(400);
    }
    const urls = [
      '/stash/snapshots?limit=0',
      '/stash/snapshots?limit=201',
      '/stash/snapshots?before=x',
      '/stash/snapshots/1?limit=501',
      '/stash/snapshots/1?after=noslash',
      '/stash/snapshots/x',
      '/stash/tabs?game=poe3',
      '/stash/tabs?league=..',
      '/stash/tabs?other=1',
      '/stash/tabs?limit=0',
      '/stash/tabs?limit=1001',
    ];
    for (const url of urls) {
      expect([url, (await get(url)).status]).toEqual([url, 400]);
    }
  });

  it('a PoE1 store that is not open answers 503 PoE1 store unavailable, no configured league 400', async () => {
    const down = await appOf(opened, {
      store: () => ({ ok: false, error: { code: 'store.unavailable', game: 'poe1' } }),
    });
    for (const url of ['/stash/tabs', '/stash/snapshots', '/stash/snapshots/1']) {
      expect(await down.get(url)).toEqual({
        status: 503,
        body: { code: 'internal_error', message: 'PoE1 store unavailable' },
      });
    }
    expect((await down.put(`/stash/tabs/${TAB.a}`, { tracked: true })).status).toBe(503);

    const none = await appOf(opened, { league: () => null });
    expect((await none.get('/stash/tabs')).status).toBe(400);
    expect((await none.get('/stash/tabs?league=Mercenaries')).status).toBe(200);
  });

  it('a failed prune-mark read answers 503, never the items as if kept', async () => {
    const { stash } = await appOf(opened);
    const error = { code: 'store.read', detail: 'disk gone' } as const;
    const down = { ...stash, itemsPruned: () => ({ ok: false, error }) as const };
    const { get } = await appOf(opened, { store: () => ({ ok: true, value: down }) });
    expect((await get('/stash/snapshots/1')).status).toBe(503);
  });

  it('a failed read answers 503 with no store text', async () => {
    const { stash } = await appOf(opened);
    const failed = { ok: false, error: { code: 'store.read', detail: 'disk gone' } } as const;
    const down = {
      ...stash,
      tabs: () => failed,
      items: () => failed,
      snapshots: () => failed,
    };
    const { get } = await appOf(opened, { store: () => ({ ok: true, value: down }) });
    for (const url of ['/stash/tabs', '/stash/snapshots', '/stash/snapshots/1']) {
      expect(await get(url)).toEqual({
        status: 503,
        body: { code: 'internal_error', message: 'the stash is unavailable' },
      });
    }
  });
});
