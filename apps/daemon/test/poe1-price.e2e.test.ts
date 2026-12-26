// @layer e2e. S23 R7, R34, R35, AC5, AC28: the composed daemon (runMain) prices a PoE1 rare over fake GGG and a stored
// poe.ninja pass, records it in state-poe1.db only and answers the second ask cached; an APT bundle planted to throw
// leaves the daemon up with one game-data.poe1-init-failed line, PoE1 asks refused no-game-data and PoE2 as before.
// lift-verified 2026-11-29 no-restricted-imports fires on node:fs without it
// eslint-disable-next-line no-restricted-imports -- the test builds and removes its own temp data folders and reads its token
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LeagueIdSchema, parseJsonText } from '@exile-workbench/contracts';
import { loopbackFetch, readFixture } from '@exile-workbench/config/testing';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import { ensureAptCoreBundle } from '@exile-workbench/game-data/build-apt';
import { tapeAnswer } from '@exile-workbench/trade/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hurry, isBankPacing } from './hurried-clock.ts';
import { createClock } from '../src/adapters/clock.ts';
import { runMain } from '../src/compose.ts';
import { MODULES } from '../src/modules.ts';
import { poe1PassRow } from '../src/modules/ninja-poe1/index.ts';
import { ownAccountsKey } from '../src/modules/price/index.ts';
import { createStoreLog, openDaemonStore, openPoe1Store } from '../src/start/store.ts';
import { beltRung0, beltText, seedBeltRun, type BeltRung0 } from './poe2-belt-seed.ts';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const GAME_DATA_DIR = fileURLToPath(new URL('../../../packages/game-data/', import.meta.url));
const READY = /daemon\.ready: 127\.0\.0\.1:(\d+)/;
// Two composed daemons, each opening both stores and initing EE2 and APT, under gate load.
const WORLD_TIMEOUT_MS = 120_000;
const LEAGUE_NAME = 'Mercenaries';
const LEAGUE = LeagueIdSchema.parse(LEAGUE_NAME);
const RARE = readFixture('packages/game-data/test/fixtures/poe1/items/11-rare.txt');
const UNID_UNIQUE = readFixture(
  'packages/game-data/test/fixtures/poe1/items/04-unid-unique-unresolved.txt',
);
const POE1_SEARCH = 'packages/contracts/fixtures/trade/poe1-search.json';
const POE1_FETCH = 'packages/contracts/fixtures/trade/poe1-fetch.json';
const TRADE2_LEAGUES = 'packages/contracts/fixtures/trade2/r1.json';
// The PoE1 tape per path prefix; trade2's recorded leagues answer (the trade module's start read) on every other path.
const TAPES = [
  ['/api/trade/search/', POE1_SEARCH],
  ['/api/trade/fetch/', POE1_FETCH],
] as const;
const PLANTED = 'data:text/javascript,throw new Error("planted at init")';
// The PoE1 rare asked as PoE2: EE2 refuses its text, never the PoE1 row's cached answer.
const POE2_RARE_MISS = {
  status: 400,
  body: { ok: false, reason: 'line-not-read', error: 'line not read: Two-Toned Boots' },
} as const;

// The rows are read through the store's own better-sqlite3, typed by the members used (as cache-key-migration does).
type Db = {
  readonly prepare: (sql: string) => { readonly all: () => unknown[] };
  readonly close: () => unknown;
};
type DbCtor = new (path: string, options: { readonly readonly: boolean }) => Db;
const isDbCtor = (value: unknown): value is DbCtor => typeof value === 'function';

/** Each row's kind and league in one state file, in write order. */
const rowsOf = (path: string): unknown[] => {
  const loaded: unknown = createRequire(join(ROOT, 'packages/store/package.json'))(
    'better-sqlite3',
  );
  if (!isDbCtor(loaded)) {
    throw new Error('better-sqlite3 did not load as a constructor');
  }
  const db = new loaded(path, { readonly: true });
  try {
    return db.prepare('SELECT kind, league FROM price_checks ORDER BY id').all();
  } finally {
    db.close();
  }
};

/** Fake GGG behind the own transport's http: PoE1's search and fetch tapes on /api/trade/, trade2's leagues elsewhere. */
const fakeGgg =
  (sent: string[]) =>
  async (url: string): Promise<Response> => {
    const path = new URL(url).pathname;
    sent.push(path);
    const tape = TAPES.find(([prefix]) => path.startsWith(prefix))?.[1] ?? TRADE2_LEAGUES;
    const answer = tapeAnswer(tape);
    return Promise.resolve(
      new Response(answer.body, { status: answer.status, headers: answer.headers }),
    );
  };

/** A data folder with both leagues set, the stored PoE1 pass a run's rates come from (R27) and PoE2's cached belt run. */
const seededFolder = async (belt: BeltRung0): Promise<string> => {
  const dataDir = await mkdtemp(join(tmpdir(), 'ew-poe1-price-'));
  await writeFile(
    join(dataDir, 'settings.json'),
    JSON.stringify({
      v: 1,
      trade: { poe1League: LEAGUE_NAME, poe2League: LEAGUE_NAME, contact: 'user@example.com' },
    }),
  );
  const opts = { dataDir, clock: createClock(), modules: [], log: createStoreLog() };
  const poe2 = await openDaemonStore(opts);
  if (!poe2.ok) {
    throw new Error(poe2.error.detail);
  }
  const poe1 = await openPoe1Store(poe2.value, opts);
  if (!poe1.ok) {
    throw new Error(poe1.error.detail);
  }
  // poe.ninja's compact wire form: the fixture is stored pretty-printed (D-S23X-4).
  const pretty = parseJsonText(
    readFixture('packages/contracts/fixtures/ninja-poe1/dense-overview.json'),
  );
  if (!pretty.ok) {
    throw new Error('the dense fixture is no JSON');
  }
  const body = JSON.stringify(pretty.value);
  const inserted = await poe1.value.ninja.insertPass(
    poe1PassRow({
      league: LEAGUE,
      body,
      bodySha256: createHash('sha256').update(body).digest('hex'),
      wallMs: createClock().nowMs(),
    }),
  );
  await seedBeltRun(poe2.value.pricing.recordAsk, {
    rung0: belt,
    league: LEAGUE,
    ownKey: ownAccountsKey([]),
  });
  await poe1.value.close();
  await poe2.value.close();
  if (!inserted.ok) {
    throw new Error(inserted.error.detail);
  }
  return dataDir;
};

type Daemon = {
  readonly port: number;
  readonly token: string;
  readonly out: readonly string[];
  readonly exited: Promise<number>;
};

const startDaemon = async (
  dataDir: string,
  o: { readonly sent: string[]; readonly aptBundleUrl: URL; readonly bundleUrl: URL },
): Promise<Daemon> => {
  const out: string[] = [];
  const port = Promise.withResolvers<number>();
  const exited = runMain({
    argv: ['--data-dir', dataDir, '--port', '0'],
    localAppData: undefined,
    mainDir: SRC,
    hubDir: 'ew-test-no-hub',
    modules: MODULES,
    build: { version: '0.0.0', revision: 'test' },
    trade: {
      transports: [],
    },
    http: fakeGgg(o.sent),
    gameData: { dir: GAME_DATA_DIR, bundleUrl: o.bundleUrl, aptBundleUrl: o.aptBundleUrl },
    io: {
      stdout: (text) => {
        out.push(text);
        const found = READY.exec(out.join(''))?.[1];
        if (found !== undefined) {
          port.resolve(Number(found));
        }
      },
      stderr: (text) => {
        out.push(text);
      },
    },
  });
  exited.then(
    (code) => {
      port.reject(new Error(`daemon exited ${String(code)} before ready: ${out.join('')}`));
    },
    (error: unknown) => {
      port.reject(error);
    },
  );
  const bound = await port.promise;
  return {
    port: bound,
    token: await readFile(join(dataDir, 'daemon-token'), 'ascii'),
    out,
    exited,
  };
};

type Answer = { readonly status: number; readonly body: unknown };

const call = async (
  daemon: Daemon,
  request: { readonly method: 'GET' | 'POST'; readonly path: string; readonly json?: unknown },
): Promise<Answer> => {
  const json = request.json === undefined ? {} : { 'content-type': 'application/json' };
  const response = await loopbackFetch(daemon.port, request.path, {
    // A PoE1 /price walk over the taped trade run outlasts the 15 s loopback default: the world's own deadline bounds it.
    signal: AbortSignal.timeout(WORLD_TIMEOUT_MS),
    method: request.method,
    headers: { 'x-apt-token': daemon.token, ...json },
    ...(request.json === undefined ? {} : { body: JSON.stringify(request.json) }),
  });
  const body: unknown = await response.json();
  return { status: response.status, body };
};

const price = async (daemon: Daemon, game: 'poe1' | 'poe2', itemText = RARE): Promise<Answer> =>
  call(daemon, {
    method: 'POST',
    path: '/price',
    json: { game, itemText, unit: game === 'poe1' ? 'chaos' : 'exalted' },
  });

/** Every line of the daemon's log day files (the logger writes there, not to stdout). */
const logLinesOf = async (dataDir: string): Promise<string[]> => {
  const dir = join(dataDir, 'logs');
  const files = await readdir(dir);
  const texts = await Promise.all(files.map(async (name) => readFile(join(dir, name), 'utf8')));
  return texts.flatMap((text) => text.split('\n'));
};

/** One daemon's asks: a stored session first (the own transport sends nothing without one), then each ask in turn. */
type World = {
  readonly first: Answer;
  readonly second: Answer;
  /** PoE2's seeded belt: its cached run, the answer a working PoE2 path gives. */
  readonly poe2: Answer;
  /** The PoE1 rare's text asked as PoE2: never the PoE1 row. */
  readonly poe2Rare: Answer;
  readonly unidUnique: Answer;
  readonly sent: readonly string[];
  readonly lines: readonly string[];
  readonly poe1Rows: readonly unknown[];
  readonly poe2Rows: readonly unknown[];
};

const worldOf = async (o: {
  readonly aptBundleUrl: URL;
  readonly bundleUrl: URL;
  readonly belt: BeltRung0;
}) => {
  const dataDir = await seededFolder(o.belt);
  const sent: string[] = [];
  const daemon = await startDaemon(dataDir, { ...o, sent });
  try {
    await call(daemon, {
      method: 'POST',
      path: '/trade/session',
      json: { poesessid: '0123456789abcdef0123456789abcdef' },
    });
    const first = await price(daemon, 'poe1');
    const second = await price(daemon, 'poe1');
    const poe2 = await price(daemon, 'poe2', beltText());
    const poe2Rare = await price(daemon, 'poe2');
    const unidUnique = await call(daemon, {
      method: 'POST',
      path: '/price',
      json: { game: 'poe1', itemText: UNID_UNIQUE, unit: 'chaos' },
    });
    await call(daemon, { method: 'POST', path: '/shutdown' });
    await daemon.exited;
    const world: World = {
      first,
      second,
      poe2,
      poe2Rare,
      unidUnique,
      sent,
      lines: await logLinesOf(dataDir),
      poe1Rows: rowsOf(join(dataDir, 'state-poe1.db')),
      poe2Rows: rowsOf(join(dataDir, 'state-poe2.db')),
    };
    return { dataDir, world };
  } catch (error) {
    await rm(dataDir, { recursive: true, force: true });
    throw error;
  }
};

/** A body's members the two worlds share: its kind of answer, not its timing. */
const shapeOf = (answer: Answer) => {
  const body = typeof answer.body === 'object' && answer.body !== null ? answer.body : {};
  return {
    status: answer.status,
    ok: 'ok' in body ? body.ok : null,
    reason: 'reason' in body ? body.reason : null,
    cached: 'cached' in body ? body.cached : null,
  };
};

// Kept at this level for the composed daemon from the door to the store file.
describe('PoE1 price e2e', () => {
  // The bank paces a price walk over the recorded rate limits: those waits pass on a clock 20 times faster.
  beforeAll(() => {
    hurry(isBankPacing);
  });
  const held: { healthy?: World; planted?: World; dirs: string[] } = { dirs: [] };
  const worlds = (): { readonly healthy: World; readonly planted: World } => {
    if (held.healthy === undefined || held.planted === undefined) {
      throw new Error('beforeAll did not build the worlds');
    }
    return { healthy: held.healthy, planted: held.planted };
  };

  beforeAll(async () => {
    const bundleUrl = await ensureEe2CoreBundle();
    const aptBundleUrl = await ensureAptCoreBundle();
    const belt = await beltRung0(LEAGUE);
    const healthy = await worldOf({ bundleUrl, aptBundleUrl, belt });
    held.dirs.push(healthy.dataDir);
    held.healthy = healthy.world;
    const planted = await worldOf({ bundleUrl, aptBundleUrl: new URL(PLANTED), belt });
    held.dirs.push(planted.dataDir);
    held.planted = planted.world;
  }, WORLD_TIMEOUT_MS);

  afterAll(async () => {
    for (const dir of held.dirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('with the APT bundle planted to throw the daemon starts, logs one game-data.poe1-init-failed line, a PoE1 ask answers no-game-data PoE1 game data did not load and a PoE2 belt answers its cached run in both worlds', () => {
    const { healthy, planted } = worlds();

    expect(planted.lines.filter((line) => line.includes('game-data.poe1-init-failed'))).toEqual([
      expect.stringContaining('planted at init'),
    ]);
    expect(planted.first).toEqual({
      status: 503,
      body: {
        ok: false,
        reason: 'no-game-data',
        error:
          'PoE1 game data did not load: apt core: the APT bundle did not load: planted at init',
      },
    });
    expect(planted.sent.filter((path) => path.startsWith('/api/trade/'))).toEqual([]);
    // PoE2's belt answers its seeded cached run in both worlds: EE2 built the input and the route read the PoE2 file.
    expect(shapeOf(healthy.poe2)).toEqual({ status: 200, ok: true, reason: null, cached: true });
    expect(shapeOf(planted.poe2)).toEqual(shapeOf(healthy.poe2));
  });

  it('a poe1 rare walks /api/trade/search on the PoE1 league, records in state-poe1.db and none in state-poe2.db, answers cached on the second ask, and the same text as poe2 is the EE2 refusal with no PoE1 row in state-poe2.db', () => {
    const { healthy } = worlds();

    expect(healthy.sent).toContain(`/api/trade/search/${LEAGUE_NAME}`);
    expect(healthy.sent.filter((path) => path.startsWith('/api/trade2/search/'))).toEqual([]);
    expect(shapeOf(healthy.first)).toMatchObject({ status: 200, ok: true, cached: false });
    expect(shapeOf(healthy.second)).toMatchObject({ status: 200, ok: true, cached: true });
    expect(healthy.poe1Rows).toEqual([
      { kind: 'run', league: LEAGUE_NAME },
      // S5 R14: a cache hit is written as a replay of the run's row.
      { kind: 'replay', league: LEAGUE_NAME },
      // The unidentified unique's candidates run.
      { kind: 'run', league: LEAGUE_NAME },
    ]);
    // state-poe2.db: the seeded belt run, its cache hit and the PoE1 text's refusal; no PoE1 run.
    expect(healthy.poe2Rows).toEqual([
      { kind: 'run', league: LEAGUE_NAME },
      { kind: 'replay', league: LEAGUE_NAME },
      { kind: 'refused', league: LEAGUE_NAME },
    ]);
    expect(healthy.poe2Rare).toEqual(POE2_RARE_MISS);
  });

  it('a poe1 unidentified unique on a shared base answers the no-market candidates run over the PoE1 pass at 0 spend, divine only', () => {
    const { healthy } = worlds();

    expect(healthy.unidUnique).toMatchObject({
      status: 200,
      body: {
        ok: true,
        game: 'poe1',
        status: 'no-market',
        spend: { searches: 0, fetches: 0 },
      },
    });
    const body = healthy.unidUnique.body;
    // The PoE1 pass has no exalted rate and the answer invents none.
    expect(body).not.toHaveProperty('rates.exalted');
    const names =
      typeof body === 'object' && body !== null && 'uniqueCandidates' in body
        ? body.uniqueCandidates
        : [];
    expect(Array.isArray(names) ? names.length : 0).toBeGreaterThan(1);
  });
});
