// @layer module. S35 R12, R13: the three upserts by old id (a second run changes nothing, ops of at most 500 rows), and the list over
// the builds fixture's archive: each character once at its newest row, every filter on that row, the fixture's order and pages.
import { readFixture } from '@exile-workbench/config/testing';
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AgentBuildsQuerySchema, LeagueIdSchema, parseJsonText } from '@exile-workbench/contracts';
import { createTestStore, type TestStore } from '../../testing/create-test-store.ts';
import { fullSchemaDb, fullSchemaFolders } from '../../testing/full-schema.ts';
import { BuildsArchiveSchema, rowsOfArchive, type BuildsRows } from './fixture-archive.testing.ts';
import { listPageQuery, listTotalQuery } from './list.ts';
import type { BuildListQuery, BuildListRow, BuildsStore } from './types.ts';
import { BUILD_UPSERT_ROWS, upsertOps } from './upserts.ts';

const NOW = Date.UTC(2026, 11, 9, 12, 0, 0);
const INDEX = 'build_characters_league_account_name_last_seen_at_idx';

const FixtureSchema = z.looseObject({ league: LeagueIdSchema, archive: BuildsArchiveSchema });
const parsed = parseJsonText(readFixture('packages/contracts/fixtures/agent/agent-builds.json'));
if (!parsed.ok) {
  throw new Error(parsed.error);
}
const raw = z.record(z.string(), z.unknown()).parse(parsed.value);
const fixture = FixtureSchema.parse(raw);
const LEAGUE = fixture.league;
const ROWS = rowsOfArchive(LEAGUE, fixture.archive);
const BASE = ROWS.characters[0];
if (BASE === undefined) {
  throw new Error('the fixture holds no character');
}

const write = async (t: TestStore, rows: BuildsRows): Promise<readonly number[]> => {
  const settle = async <T>(p: Promise<T>): Promise<T> => {
    await t.mono.advanceAsync(0);
    return p;
  };
  const counts: number[] = [];
  for (const result of [
    await settle(t.store.builds.upsertRuns(rows.runs)),
    await settle(t.store.builds.upsertCharacters(rows.characters)),
    await settle(t.store.builds.upsertSightings(rows.sightings)),
  ]) {
    if (!result.ok) {
      throw new Error(result.error.code);
    }
    counts.push(result.value);
  }
  return counts;
};

const queryOf = (request: string): BuildListQuery => {
  const q = AgentBuildsQuerySchema.parse(
    Object.fromEntries(new URLSearchParams(request.replace(/^\?/, ''))),
  );
  // `game` rides along unread: the store reads one league.
  return { ...q, league: LEAGUE };
};

// The door's mapping of a row, written out here so the test reads the fixture's members directly.
const asAnswerRow = (row: BuildListRow, q: BuildListQuery): Readonly<Record<string, unknown>> => ({
  account: row.account,
  name: row.name,
  class: row.class,
  mainSkill: row.mainSkill,
  level: row.level,
  asOf: new Date(row.firstSeenAt).toISOString(),
  lastSeen: new Date(row.lastSeenAt).toISOString(),
  snapshotId: row.lastRunId,
  ...(q.includePob ? { pob: row.pob } : {}),
});

const ResponseSchema = z.looseObject({ total: z.number(), rows: z.array(z.unknown()) });

const listed = (builds: BuildsStore, q: BuildListQuery) => {
  const result = builds.list(q);
  if (!result.ok) {
    throw new Error(result.error.detail);
  }
  return {
    total: result.value.total,
    rows: result.value.rows.map((row) => asAnswerRow(row, q)),
  };
};

const planOf = (db: Database.Database, q: { sql: string; parameters: readonly unknown[] }) =>
  db
    .prepare(`EXPLAIN QUERY PLAN ${q.sql}`)
    .all(...q.parameters)
    .map((row) => z.object({ detail: z.string() }).parse(row).detail);

describe('builds store', () => {
  it('the fixture archive lands by old id, a second run of the same rows changes nothing, a changed row changes one', async () => {
    const t = createTestStore({ folders: fullSchemaFolders(), now: NOW });

    expect(await write(t, ROWS)).toEqual([3, 6, 7]);
    expect(await write(t, ROWS)).toEqual([0, 0, 0]);
    const [first, ...rest] = ROWS.runs;
    if (first === undefined) {
      throw new Error('no run');
    }
    expect(await write(t, { ...ROWS, runs: [{ ...first, error: 'x' }, ...rest] })).toEqual([
      1, 0, 0,
    ]);
    await t.mono.advanceAsync(0);
    await t.store.close();
  });

  it(`rows go in ops of at most ${String(BUILD_UPSERT_ROWS)}`, () => {
    const sightings = Array.from({ length: 1001 }, (_, i) => ({
      runId: 1,
      characterId: i,
      seenAt: NOW,
    }));
    expect(upsertOps('build_sightings', sightings).map((op) => op.row)).toEqual([
      { table: 'build_sightings', rows: 500 },
      { table: 'build_sightings', rows: 500 },
      { table: 'build_sightings', rows: 1 },
    ]);
    expect(upsertOps('build_runs', [])).toEqual([]);
  });

  it("every list request of the fixture answers its response's total and rows", async () => {
    const t = createTestStore({ folders: fullSchemaFolders(), now: NOW });
    await write(t, ROWS);
    const keys = [
      '',
      'pob',
      'level',
      'page',
      'account',
      'unchanged',
      'usesOldRow',
      'empty',
    ] as const;
    for (const key of keys) {
      const request = z.string().parse(raw[key === '' ? 'request' : `${key}Request`]);
      const response = ResponseSchema.parse(raw[key === '' ? 'response' : `${key}Response`]);
      expect({ key, ...listed(t.store.builds, queryOf(request)) }).toEqual({
        key,
        total: response.total,
        rows: response.rows,
      });
    }
    await t.mono.advanceAsync(0);
    await t.store.close();
  });

  it('pages over rows of one level and one name neither repeat nor lose a row, and another league is not listed', async () => {
    const t = createTestStore({ folders: fullSchemaFolders(), now: NOW });
    const same = ['c', 'a', 'b'].map((account, i) => ({
      ...BASE,
      id: 100 + i,
      account,
      name: 'Same',
      level: 90,
    }));
    await write(t, {
      runs: [],
      characters: [...same, { ...BASE, id: 200, league: 'Standard' }],
      sightings: [],
    });
    const page = (offset: number) =>
      listed(t.store.builds, {
        league: LEAGUE,
        limit: 1,
        offset,
        includePob: false,
      }).rows.map((row) => row['account']);
    expect([page(0), page(1), page(2), page(3)]).toEqual([['a'], ['b'], ['c'], []]);
    await t.mono.advanceAsync(0);
    await t.store.close();
  });

  it('EXPLAIN QUERY PLAN of the page and the total reads the league through the character index, never a full SCAN of the table', () => {
    const db = fullSchemaDb();
    const q: BuildListQuery = {
      league: LEAGUE,
      class: 'Deadeye',
      uses: 'Ice Shot',
      minLevel: 80,
      limit: 50,
      offset: 0,
      includePob: true,
    };
    for (const compiled of [listPageQuery(q), listTotalQuery(q)]) {
      const plan = planOf(db, compiled);
      expect(plan.some((d) => d.startsWith('SEARCH c USING INDEX') && d.includes(INDEX))).toBe(
        true,
      );
      expect(plan.filter((d) => /^SCAN c\b/.test(d))).toEqual([]);
    }
    db.close();
  });

  it('a read over a broken table answers Err(store.read), never an empty list', async () => {
    const t = createTestStore({ folders: fullSchemaFolders(), now: NOW });
    await write(t, {
      runs: [],
      characters: [{ ...BASE, payload: 'not json' }],
      sightings: [],
    });
    const result = t.store.builds.list({
      league: LEAGUE,
      uses: 'Spark',
      limit: 50,
      offset: 0,
      includePob: false,
    });
    expect(result).toMatchObject({ ok: false, error: { code: 'store.read' } });
    await t.mono.advanceAsync(0);
    await t.store.close();
  });
});
