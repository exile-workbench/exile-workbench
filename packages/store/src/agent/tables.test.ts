// @layer module. S34 R17, S35 R9 (AC17): agent_searches and agent_characters migrate in both game stores over existing data, read back through Store.agent, and stay append-only.
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { LeagueIdSchema } from '@exile-workbench/contracts';
import { createTestStore } from '../../testing/create-test-store.ts';
import { fullSchemaDb, fullSchemaFolders } from '../../testing/full-schema.ts';
import { scanStoreSource } from '../../testing/source-scan.ts';
import { MODULE_TABLES } from '../generated/module-tables.ts';
import { applyMigrations, type MigrationFolder } from '../migrations.ts';
import { MUTABLE_TABLES, STORE_FOLDER_MODULES } from '../mutable-tables.ts';
import { guardWriterDb } from '../writer/guarded-db.ts';
import { StatementRefused } from '../writer/statement-guard.ts';
import type { AgentSearchDraft } from './types.ts';

const NOW = Date.UTC(2026, 11, 9, 12, 0, 0);
const LEAGUE = LeagueIdSchema.parse('Standard');
const NEW_MODULES: readonly string[] = ['agent', 'builds'] as const;
const SCAN_FIXTURE = fileURLToPath(new URL('../../testing/fixtures/scan', import.meta.url));
const migrationDeps = {
  nowMs: () => NOW,
  logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
} as const;

const migrate = (db: Database.Database, folders: readonly MigrationFolder[]): void => {
  const applied = applyMigrations(db, folders, migrationDeps);
  if (!applied.ok) {
    throw new Error(`${applied.error.code}: ${applied.error.detail}`);
  }
};

const namesOf = (db: Database.Database, type: 'table' | 'index'): string[] =>
  db
    .prepare<[string], { readonly name: string }>(
      "SELECT name FROM sqlite_master WHERE type = ? AND name LIKE 'agent%' ORDER BY name",
    )
    .all(type)
    .map((row) => row.name);

const refusedBy = (run: () => unknown): boolean => {
  try {
    run();
    return false;
  } catch (error) {
    return error instanceof StatementRefused;
  }
};

const searchOf = (over: Partial<AgentSearchDraft>): AgentSearchDraft => ({
  ts: NOW,
  league: LEAGUE,
  queryHash: 'q'.repeat(64),
  shapeHash: 's'.repeat(64),
  query: '{"query":{}}',
  top: 10,
  offset: 0,
  queryId: 'Qid1',
  total: 30,
  resultIds: '["a","b"]',
  listings: '[]',
  fetchError: null,
  replayOf: null,
  match: null,
  purpose: 'test',
  build: null,
  searches: 1,
  fetches: 1,
  ...over,
});

describe('agent tables', () => {
  it('both game stores migrate agent_searches and agent_characters, an UPDATE or DELETE statement in packages/store/src/agent is refused by the S9 R3 scan', () => {
    const before = fullSchemaFolders().filter((folder) => !NEW_MODULES.includes(folder.module));
    for (const game of ['poe2', 'poe1'] as const) {
      // A game store of the existing tables holding its stamp and a row, then migrated forward with every folder.
      const db = new Database(':memory:');
      migrate(db, before);
      db.prepare("INSERT INTO meta (key, value, updated_at) VALUES ('store_game', ?, 0)").run(game);
      db.prepare(
        'INSERT INTO scan_runs (scanned_at_ms, league, query_id, asked, alive, complete) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(NOW, LEAGUE, 'q1', 1, 1, 1);
      expect(namesOf(db, 'table')).toEqual([]);

      migrate(db, fullSchemaFolders());
      expect(namesOf(db, 'table')).toEqual(['agent_characters', 'agent_searches']);
      expect(namesOf(db, 'index')).toEqual([
        'agent_characters_account_name_ts_idx',
        'agent_searches_league_query_hash_ts_idx',
        'agent_searches_league_shape_hash_ts_idx',
      ]);
      expect(db.prepare("SELECT value FROM meta WHERE key = 'store_game'").get()).toEqual({
        value: game,
      });
      expect(db.prepare('SELECT count(*) AS n FROM scan_runs').get()).toEqual({ n: 1 });
      db.close();
    }

    // S9 R3: the agent folder holds no UPDATE or DELETE word, and the committed scan fixture's UPDATE, upsert and
    // DELETE files fail when their folders belong to module agent.
    const committed = scanStoreSource({
      root: fileURLToPath(new URL('..', import.meta.url)),
      folderModules: STORE_FOLDER_MODULES,
      list: MUTABLE_TABLES,
      moduleTables: MODULE_TABLES,
    });
    expect(committed.failures).toEqual([]);
    expect(committed.hits.filter((hit) => hit.folder === 'agent')).toEqual([]);
    expect(STORE_FOLDER_MODULES['agent']).toBe('agent');
    const planted = scanStoreSource({
      root: SCAN_FIXTURE,
      folderModules: { meta: 'agent', pricing: 'agent', foo: 'agent' },
      list: MUTABLE_TABLES,
      moduleTables: MODULE_TABLES,
    });
    expect(planted.hits.length).toBeGreaterThan(0);
    expect(planted.failures).toHaveLength(planted.hits.length);
    expect(new Set(planted.failures.map((failure) => failure.replace(/^.*: /u, '')))).toEqual(
      new Set(['module agent owns no entry with a set', 'module agent owns no delete']),
    );

    expect(MUTABLE_TABLES.map((entry) => entry.table)).not.toContain('agent_searches');
    expect(MUTABLE_TABLES.map((entry) => entry.table)).not.toContain('agent_characters');
    const guarded = guardWriterDb(fullSchemaDb(), MUTABLE_TABLES);
    const refused = [
      'UPDATE "agent_searches" SET "listings" = ?',
      'DELETE FROM "agent_searches"',
      'UPDATE "agent_characters" SET "body" = ?',
      'DELETE FROM "agent_characters"',
    ].map((sql) => refusedBy(() => guarded.prepare(sql)));
    guarded.close();
    expect(refused).toEqual([true, true, true, true]);
  });

  it('Store.agent writes a fresh call, a page fetch and a pure replay and reads the anchor, the near rows, the root rows and the fresh character half', async () => {
    const t = createTestStore({ folders: fullSchemaFolders(), now: NOW });
    const run = async <T>(write: Promise<T>): Promise<T> => {
      await t.mono.advanceAsync(0);
      return write;
    };
    const { searches, characters } = t.store.agent;

    const root = await run(searches.insert(searchOf({})));
    expect(root).toEqual({ ok: true, value: 1 });
    await run(
      searches.insert(
        searchOf({ ts: NOW + 1, offset: 10, resultIds: null, replayOf: 1, searches: 0 }),
      ),
    );
    await run(
      searches.insert(
        searchOf({
          ts: NOW + 2,
          resultIds: null,
          listings: null,
          replayOf: 1,
          match: 'exact',
          searches: 0,
          fetches: 0,
        }),
      ),
    );

    const window = { league: LEAGUE, sinceTs: NOW };
    expect(searches.newestAnchor({ ...window, queryHash: 'q'.repeat(64) })).toEqual({
      ok: true,
      value: { id: 1, ...searchOf({}) },
    });
    expect(
      searches.newestAnchor({ ...window, sinceTs: NOW + 1, queryHash: 'q'.repeat(64) }),
    ).toEqual({ ok: true, value: null });
    const near = searches.newestNear({ ...window, shapeHash: 's'.repeat(64), limit: 5 });
    expect(near.ok && near.value.map((row) => row.id)).toEqual([1]);
    const rows = searches.rowsOf(1);
    expect(rows.ok && rows.value.map((row) => [row.id, row.replayOf, row.match])).toEqual([
      [3, 1, 'exact'],
      [2, 1, null],
      [1, null, null],
    ]);

    const fetched = await run(
      characters.insert({
        ts: NOW,
        game: 'poe1',
        account: 'Account1#0001',
        name: 'Character1',
        status: 200,
        list: null,
        items: '{"items":[]}',
        passives: null,
        body: null,
        fetchedAt: NOW,
        replayOf: null,
        refusal: null,
      }),
    );
    expect(fetched).toEqual({ ok: true, value: 1 });
    const key = {
      game: 'poe1',
      account: 'Account1#0001',
      name: 'Character1',
      sinceTs: NOW,
    } as const;
    const items = characters.freshOf({ ...key, half: 'items' });
    expect(items.ok && items.value?.items).toBe('{"items":[]}');
    expect(characters.freshOf({ ...key, half: 'passives' })).toEqual({ ok: true, value: null });
    expect(characters.freshOf({ ...key, half: 'items', sinceTs: NOW + 1 })).toEqual({
      ok: true,
      value: null,
    });
    await run(t.store.close());
  });
});
