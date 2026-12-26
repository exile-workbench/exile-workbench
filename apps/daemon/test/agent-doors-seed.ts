// The agent doors e2e's data folder (M3d Task 10): the Hub seed's PoE1 and PoE2 poe.ninja passes, the builds fixture's
// archive in both games' build tables, PoE2's cached belt run, a stored session cookie canary, and PoB2's Settings.xml
// with a token canary in a folder of its own (never the machine's). Test code only.
import { join } from 'node:path';
import { readFixture } from '@exile-workbench/config/testing';
import { parseJsonText, type Game } from '@exile-workbench/contracts';
import { buildsArchiveOf, buildsRowsOf } from '@exile-workbench/store/testing';
import { createSessionStore } from '@exile-workbench/trade';
import { createClock } from '../src/adapters/clock.ts';
import { createFsAdapter } from '../src/adapters/fs.ts';
import { ownAccountsKey } from '../src/modules/price/index.ts';
import { createStoreLog, openDaemonStore, openPoe1Store } from '../src/start/store.ts';
import { seedHub } from './hub-poe1-seed.ts';
import { leagueOf, must, POE1_LEAGUE, POE2_LEAGUE, type OneStore } from './hub-seed-kit.ts';
import { CONTACT, fakeDpapi } from './local-daemon.ts';
import { beltRung0, seedBeltRun } from './poe2-belt-seed.ts';

/** The session cookie the daemon holds: a value GGG may echo, never in an answer, a log line or a file in plain. */
export const COOKIE_CANARY = 'cookiecanary7f3e19aa0b1c2d3e4f5a6b';
/** PoB2's borrowed OAuth token: never in an answer, a log line or a file of the data folder. */
export const TOKEN_CANARY = 'TOKEN-CANARY-e2e-5d1f9c';

const DAY_SEC = 86_400;

const fixtureJson = (name: string): unknown => {
  const parsed = parseJsonText(readFixture(`packages/contracts/fixtures/agent/${name}`));
  if (!parsed.ok) {
    throw new Error(`${name} is not JSON`);
  }
  return parsed.value;
};

const member = (o: unknown, key: string): unknown =>
  typeof o === 'object' && o !== null ? Reflect.get(o, key) : undefined;

/** The builds fixture's archive rows under the game's configured league. */
const seedBuilds = async (store: OneStore, game: Game): Promise<void> => {
  const archive = buildsArchiveOf(member(fixtureJson('agent-builds.json'), 'archive'));
  const rows = buildsRowsOf(leagueOf(game), archive);
  must('build runs', await store.builds.upsertRuns(rows.runs));
  must('build characters', await store.builds.upsertCharacters(rows.characters));
  must('build sightings', await store.builds.upsertSightings(rows.sightings));
};

export type AgentDoorsFolder = {
  readonly dataDir: string;
  /** PoB2's Settings.xml: in a folder of its own, outside the data folder. */
  readonly settingsXml: string;
};

/** A data folder (made by the harness's `folder`) seeded for every door of both games. */
export const seedAgentDoors = async (
  folder: (sections: Readonly<Record<string, Readonly<Record<string, string>>>>) => Promise<string>,
): Promise<AgentDoorsFolder> => {
  // A second harness folder (its settings.json unread), so the harness's clean removes it.
  const settingsXml = join(await folder({}), 'Settings.xml');
  const expiry = Math.floor(createClock().nowMs() / 1000) + DAY_SEC;
  await createFsAdapter().writeBytes(
    settingsXml,
    new TextEncoder().encode(
      `<?xml version="1.0"?>\n<PathOfBuilding2>\n\t<Accounts lastToken="${TOKEN_CANARY}" tokenExpiry="${String(expiry)}"/>\n</PathOfBuilding2>\n`,
    ),
  );
  const dataDir = await folder({
    trade: { contact: CONTACT, poe1League: POE1_LEAGUE, poe2League: POE2_LEAGUE },
    agent: { pob2Settings: settingsXml },
  });
  await seedHub(dataDir);
  const clock = createClock();
  const opts = { dataDir, clock, modules: [], log: createStoreLog() };
  const poe2 = must('the PoE2 store', await openDaemonStore(opts));
  try {
    const poe1 = must('the PoE1 store', await openPoe1Store(poe2, opts));
    try {
      await seedBuilds(poe2, 'poe2');
      await seedBuilds(poe1, 'poe1');
      await seedBeltRun(poe2.pricing.recordAsk, {
        rung0: await beltRung0(leagueOf('poe2')),
        league: leagueOf('poe2'),
        ownKey: ownAccountsKey([]),
      });
    } finally {
      await poe1.close();
    }
  } finally {
    await poe2.close();
  }
  must(
    'the session',
    await createSessionStore({ dir: dataDir, dpapi: fakeDpapi() }).save(COOKIE_CANARY),
  );
  return { dataDir, settingsXml };
};
