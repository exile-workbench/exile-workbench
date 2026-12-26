// @layer module. S35 R14, R15: snapshot is the league's newest ok run, latestRun its newest in any state, else the newest run of
// any league; the counts come from snapshot's sightings, each character once, by count then name.
import { describe, expect, it } from 'vitest';
import { LeagueIdSchema } from '@exile-workbench/contracts';
import { createTestStore, seedBuilds } from '../../testing/create-test-store.ts';
import { fullSchemaFolders } from '../../testing/full-schema.ts';
import { rowsOfArchive, type BuildsArchive } from './fixture-archive.testing.ts';

const NOW = Date.UTC(2026, 11, 9, 12, 0, 0);
const DAY = 86_400_000;
const LEAGUE = LeagueIdSchema.parse('Forbidden Rites');
const OTHER = LeagueIdSchema.parse('Rise of the Abyssal');

type Seen = {
  readonly account: string;
  readonly cls: string;
  readonly skill: string;
  readonly seenAt: number;
};

const character = ({ account, cls, skill, seenAt }: Seen) => ({
  account,
  name: `${account}-char`,
  class: cls,
  mainSkill: skill,
  level: 90,
  itemSetHash: `${account}-1`,
  seenAt,
  payload: { skills: [] },
});

// Run 1 closes ok over three characters; run 2 fails after seeing a fourth.
const twoRuns = (): BuildsArchive => [
  {
    version: '0.4.0',
    startedAt: NOW - 2 * DAY,
    endedAt: NOW - 2 * DAY + 1000,
    ok: true,
    characters: [
      character({ account: 'a', cls: 'Deadeye', skill: 'Ice Shot', seenAt: NOW - 2 * DAY + 10 }),
      character({ account: 'b', cls: 'Deadeye', skill: 'Spark', seenAt: NOW - 2 * DAY + 10 }),
      character({ account: 'c', cls: 'Titan', skill: 'Ice Shot', seenAt: NOW - 2 * DAY + 10 }),
    ],
  },
  {
    version: '0.4.1',
    startedAt: NOW - DAY,
    endedAt: NOW - DAY + 1000,
    ok: false,
    characters: [
      character({ account: 'd', cls: 'Titan', skill: 'Boneshatter', seenAt: NOW - DAY + 10 }),
    ],
  },
];

describe('summary', () => {
  it('over two runs the newer not ok, snapshot is the older, latestRun the newer, counts from snapshot sightings', async () => {
    const t = createTestStore({ folders: fullSchemaFolders(), now: NOW });
    await seedBuilds(t, rowsOfArchive(LEAGUE, twoRuns()));

    expect(t.store.builds.summary(LEAGUE)).toMatchObject({
      ok: true,
      value: {
        snapshot: { id: 1, version: '0.4.0', ok: true, league: LEAGUE },
        latestRun: { id: 2, version: '0.4.1', ok: false, league: LEAGUE },
        characters: 3,
        classes: [
          { name: 'Deadeye', count: 2 },
          { name: 'Titan', count: 1 },
        ],
        skills: [
          { name: 'Ice Shot', count: 2 },
          { name: 'Spark', count: 1 },
        ],
      },
    });
    await t.mono.advanceAsync(0);
    await t.store.close();
  });

  it('a league with no run answers snapshot null and latestRun the newest run of the other league, naming it', async () => {
    const t = createTestStore({ folders: fullSchemaFolders(), now: NOW });
    await seedBuilds(t, rowsOfArchive(OTHER, twoRuns()));

    expect(t.store.builds.summary(LEAGUE)).toMatchObject({
      ok: true,
      value: {
        snapshot: null,
        latestRun: { id: 2, league: OTHER },
        characters: 0,
        classes: [],
        skills: [],
      },
    });
    await t.mono.advanceAsync(0);
    await t.store.close();
  });
});
