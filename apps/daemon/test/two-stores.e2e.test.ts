// @layer e2e. S25 R6, R7, R9, AC4: the daemon as a real process opens state-poe1.db beside state-poe2.db; a PoE1 file stamped poe2 degrades to storePoe1 null and one warn line, while PoE2 answers as before; PoE2's backup job runs alone in both (D11).
// eslint-disable-next-line no-restricted-imports -- the test builds and reads its own temp data folders
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LeagueIdSchema, parseJson, StatusSchema, type Status } from '@exile-workbench/contracts';
import { loadScaledMs, loopbackFetch } from '@exile-workbench/config/testing';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createClock } from '../src/adapters/clock.ts';
import { ownAccountsKey } from '../src/modules/price/index.ts';
import { createStoreLog, openDaemonStore } from '../src/start/store.ts';
import { beltRung0, beltText, seedBeltRun, type BeltRung0 } from './poe2-belt-seed.ts';
import { ready, spawnMainDaemon, type Daemon } from './spawned-daemon.ts';

// Two cold daemon starts and stops, each a node child that strips TS, opens both stores and inits EE2, under gate load.
const TEST_TIMEOUT_MS = loadScaledMs(60_000);
const CALL_TIMEOUT_MS = 15_000;
const BUNDLE_TIMEOUT_MS = 120_000;
const LEAGUE = LeagueIdSchema.parse('Dawn');

/** The seeded belt run in `dataDir`'s PoE2 file, through the daemon's own store open. */
const seedCachedRun = async (dataDir: string, rung0: BeltRung0): Promise<void> => {
  const opened = await openDaemonStore({
    dataDir,
    // The daemon's own clock: the row's ts on the wall clock the daemon's 48 h cache window reads.
    clock: createClock(),
    modules: [],
    log: createStoreLog(),
  });
  if (!opened.ok) {
    throw new Error('the seed store did not open');
  }
  try {
    await seedBeltRun(opened.value.pricing.recordAsk, {
      rung0,
      league: LEAGUE,
      ownKey: ownAccountsKey([]),
    });
  } finally {
    await opened.value.close();
  }
};
/** A data folder with LEAGUE configured, so a PoE2 ask reaches the cache. */
const withLeague = async (dataDir: string): Promise<void> => {
  await mkdir(dataDir, { recursive: true });
  await writeFile(
    join(dataDir, 'settings.json'),
    JSON.stringify({ v: 1, trade: { poe2League: LEAGUE } }),
  );
};

const call = async (
  port: number,
  request: {
    readonly method: 'GET' | 'POST';
    readonly path: string;
    readonly token?: string;
    readonly json?: unknown;
  },
): Promise<{ readonly status: number; readonly body: unknown }> => {
  const token: Record<string, string> =
    request.token === undefined ? {} : { 'x-apt-token': request.token };
  const json = request.json === undefined ? {} : { 'content-type': 'application/json' };
  const response = await loopbackFetch(port, request.path, {
    method: request.method,
    headers: { ...token, ...json },
    // A hung daemon fails the call, never the whole test run.
    signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    ...(request.json === undefined ? {} : { body: JSON.stringify(request.json) }),
  });
  const body: unknown = await response.json();
  return { status: response.status, body };
};

const tokenOf = async (dataDir: string): Promise<string> =>
  readFile(join(dataDir, 'daemon-token'), 'ascii');

const statusOf = async (port: number): Promise<Status> => {
  const answer = await call(port, { method: 'GET', path: '/status' });
  return StatusSchema.parse(answer.body);
};

/** The PoE2 and PoE1 asks and the seeded PoE2 cached replay: none spends (no contact, so no trade call; not-ported). */
const priceAnswers = async (port: number, token: string) => ({
  poe2: await call(port, {
    method: 'POST',
    path: '/price',
    token,
    json: { game: 'poe2', itemText: 'Item Class: Rings', unit: 'exalted' },
  }),
  cached: await call(port, {
    method: 'POST',
    path: '/price',
    token,
    json: { game: 'poe2', itemText: beltText(), unit: 'exalted' },
  }),
  poe1: await call(port, {
    method: 'POST',
    path: '/price',
    token,
    json: { game: 'poe1', itemText: 'Item Class: Rings', unit: 'chaos' },
  }),
});

const CachedBodySchema = z.looseObject({
  cached: z.boolean(),
  cachedFrom: z.string().optional(),
  ageMinutes: z.number(),
});

const ReasonBodySchema = z.looseObject({ reason: z.string() });

/** A refusal's status and reason, its text left out. */
const reasonOf = (answer: { readonly status: number; readonly body: unknown }) => ({
  status: answer.status,
  reason: ReasonBodySchema.parse(answer.body).reason,
});

/** The answers with the cached replay's ageMinutes left out: the age reads the wall clock between seed and ask. */
const withoutAge = (answers: Awaited<ReturnType<typeof priceAnswers>>) => ({
  ...answers,
  cached: {
    ...answers.cached,
    body: { ...CachedBodySchema.parse(answers.cached.body), ageMinutes: null },
  },
});

const cachedOf = (answers: Awaited<ReturnType<typeof priceAnswers>>) => {
  const body = CachedBodySchema.safeParse(answers.cached.body);
  return {
    status: answers.cached.status,
    cached: body.data?.cached ?? null,
    cachedFrom: body.data?.cachedFrom ?? null,
  };
};

const LogLineSchema = z.looseObject({ msg: z.string(), code: z.string().optional() });

/** Every daemon log line with message `msg`, across the day files. */
const logLines = async (dataDir: string, msg: string) => {
  const dir = join(dataDir, 'logs');
  const lines: z.infer<typeof LogLineSchema>[] = [];
  for (const name of await readdir(dir)) {
    for (const text of (await readFile(join(dir, name), 'utf8')).split('\n')) {
      const line = text === '' ? null : parseJson(text, LogLineSchema, 'log line');
      if (line?.ok === true && line.value.msg === msg) {
        lines.push(line.value);
      }
    }
  }
  return lines;
};

const backupsOf = (status: Status) =>
  status.workers.filter((row) => row.name.startsWith('backup')).map((row) => [row.name, row.game]);

describe('two state files', () => {
  const folders: string[] = [];
  const daemons: Daemon[] = [];
  const built: { rung0: BeltRung0 | null } = { rung0: null };

  // EE2's core bundle is built once if missing, then read once: the belt's rung 0 for every seed.
  beforeAll(async () => {
    built.rung0 = await beltRung0(LEAGUE);
  }, BUNDLE_TIMEOUT_MS);

  afterEach(async () => {
    for (const daemon of daemons.splice(0)) {
      if (daemon.child.exitCode === null) {
        daemon.child.kill();
        await daemon.exited;
      }
    }
    await Promise.all(
      folders.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })),
    );
  });

  it(
    'with state-poe1.db stamped poe2 the start succeeds, /status.storePoe1 is null, the log holds one store.poe1-open-failed line with code store.wrong_game, backup runs alone, and a PoE2 POST /price, its seeded cached replay included, answers as before',
    async () => {
      const root = await mkdtemp(join(tmpdir(), 'ew-two-stores-'));
      folders.push(root);
      const fresh = join(root, 'fresh');
      const planted = join(root, 'planted');
      await withLeague(fresh);
      const rung0 = built.rung0;
      if (rung0 === null) {
        throw new Error('no rung 0 from beforeAll');
      }
      await seedCachedRun(fresh, rung0);

      // A fresh folder: both files open, the PoE1 store reports, each game has its backup job.
      const first = spawnMainDaemon(fresh);
      daemons.push(first);
      const firstPort = await ready(first);
      const healthy = await statusOf(firstPort);
      const healthyAnswers = await priceAnswers(firstPort, await tokenOf(fresh));
      await call(firstPort, { method: 'POST', path: '/shutdown', token: await tokenOf(fresh) });
      expect(await first.exited).toBe(0);
      // The poe2-stamped file of a clean stop under the PoE1 name.
      await withLeague(planted);
      await copyFile(join(fresh, 'state-poe2.db'), join(planted, 'state-poe1.db'));
      // PoE2's own file of the planted folder holds the same cached run (AC4).
      await seedCachedRun(planted, rung0);

      const second = spawnMainDaemon(planted);
      daemons.push(second);
      const secondPort = await ready(second);
      const degraded = await statusOf(secondPort);
      const degradedAnswers = await priceAnswers(secondPort, await tokenOf(planted));
      await call(secondPort, { method: 'POST', path: '/shutdown', token: await tokenOf(planted) });
      expect(await second.exited).toBe(0);

      expect(healthy.storePoe1?.path).toBe(join(fresh, 'state-poe1.db'));
      expect(healthy.config.poe1League).toBe('');
      // S26 R5: PoE1's backup job exists exactly while its store is open.
      expect(backupsOf(healthy)).toEqual([
        ['backup', 'poe2'],
        ['backup-poe1', 'poe1'],
      ]);
      expect(degraded.storePoe1).toBeNull();
      expect(degraded.store?.path).toBe(join(planted, 'state-poe2.db'));
      expect(backupsOf(degraded)).toEqual([['backup', 'poe2']]);
      expect((await logLines(planted, 'store.poe1-open-failed')).map((line) => line.code)).toEqual([
        'store.wrong_game',
      ]);
      expect(await logLines(fresh, 'store.poe1-open-failed')).toEqual([]);
      // S23 R34: the PoE1 answer follows its own store, so only the PoE2 answers compare across the two starts.
      const { poe1: degradedPoe1, ...degradedPoe2 } = withoutAge(degradedAnswers);
      const { poe1: healthyPoe1, ...healthyPoe2 } = withoutAge(healthyAnswers);
      expect(degradedPoe2).toEqual(healthyPoe2);
      expect(cachedOf(healthyAnswers)).toEqual({ status: 200, cached: true, cachedFrom: 'panel' });
      expect({ healthy: reasonOf(healthyPoe1), degraded: reasonOf(degradedPoe1) }).toEqual({
        healthy: { status: 503, reason: 'no-league' },
        degraded: { status: 503, reason: 'store-unavailable' },
      });
    },
    TEST_TIMEOUT_MS,
  );
});
