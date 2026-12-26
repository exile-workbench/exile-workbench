// @layer module. S35 R11 (AC11): build_runs, build_characters and build_sightings migrate in both game stores over existing data, their upserts are admitted only from packages/store/src/builds, and Store.builds answers empty over an empty store.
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

const NOW = Date.UTC(2026, 11, 9, 12, 0, 0);
const LEAGUE = LeagueIdSchema.parse('Standard');
const BUILD_TABLES = ['build_characters', 'build_runs', 'build_sightings'] as const;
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

const tablesOf = (db: Database.Database): string[] =>
  db
    .prepare<[], { readonly name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'build%' ORDER BY name",
    )
    .all()
    .map((row) => row.name);

const refusedBy = (run: () => unknown): boolean => {
  try {
    run();
    return false;
  } catch (error) {
    return error instanceof StatementRefused;
  }
};

const columnsOf = (table: string): readonly string[] | undefined =>
  MUTABLE_TABLES.find((entry) => entry.table === table)?.set.map((cell) => cell.column);

describe('build tables', () => {
  it('both game stores migrate build_runs build_characters build_sightings, and MUTABLE_TABLES names their upserts only from packages/store/src/builds', () => {
    const before = fullSchemaFolders().filter((folder) => !NEW_MODULES.includes(folder.module));
    for (const game of ['poe2', 'poe1'] as const) {
      const db = new Database(':memory:');
      migrate(db, before);
      db.prepare("INSERT INTO meta (key, value, updated_at) VALUES ('store_game', ?, 0)").run(game);
      db.prepare(
        'INSERT INTO scan_runs (scanned_at_ms, league, query_id, asked, alive, complete) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(NOW, LEAGUE, 'q1', 1, 1, 1);
      expect(tablesOf(db)).toEqual([]);

      migrate(db, fullSchemaFolders());
      expect(tablesOf(db)).toEqual([...BUILD_TABLES]);
      expect(db.prepare("SELECT value FROM meta WHERE key = 'store_game'").get()).toEqual({
        value: game,
      });
      expect(db.prepare('SELECT count(*) AS n FROM scan_runs').get()).toEqual({ n: 1 });
      db.close();
    }

    // Every non-key column is set by the upsert by old id; no build row is ever deleted.
    expect(columnsOf('build_runs')).toEqual([
      'league',
      'version',
      'started_at',
      'ended_at',
      'ok',
      'error',
      'characters',
      'source',
    ]);
    expect(columnsOf('build_characters')).toEqual([
      'league',
      'account',
      'name',
      'class',
      'main_skill',
      'level',
      'item_set_hash',
      'payload',
      'first_seen_at',
      'last_seen_at',
      'last_run_id',
    ]);
    expect(columnsOf('build_sightings')).toEqual(['seen_at']);
    expect(
      MUTABLE_TABLES.filter((entry) => entry.table.startsWith('build_')).map(
        (entry) => entry.delete,
      ),
    ).toEqual([false, false, false]);

    // Only module builds owns the three tables and only the builds folder maps to it, so no other folder's upsert is admitted.
    expect([...MODULE_TABLES.builds]).toEqual([...BUILD_TABLES]);
    expect(
      Object.entries(STORE_FOLDER_MODULES)
        .filter(([, module]) => module === 'builds')
        .map(([folder]) => folder),
    ).toEqual(['builds']);
    // The committed scan fixture's upsert (meta/) is admitted in a builds folder and refused in an agent one.
    const scanAs = (module: 'builds' | 'agent'): readonly string[] =>
      scanStoreSource({
        root: SCAN_FIXTURE,
        folderModules: { meta: module, pricing: 'price', foo: 'price' },
        list: MUTABLE_TABLES,
        moduleTables: MODULE_TABLES,
      }).failures.filter((failure) => failure.startsWith('meta/'));
    expect(scanAs('builds')).toEqual([]);
    expect(scanAs('agent').length).toBeGreaterThan(0);

    const guarded = guardWriterDb(fullSchemaDb(), MUTABLE_TABLES);
    const admitted = [
      'INSERT INTO "build_runs" ("id", "league", "version", "started_at", "source") VALUES (?, ?, ?, ?, ?) ON CONFLICT ("id") DO UPDATE SET "league" = "excluded"."league", "ok" = "excluded"."ok"',
      'INSERT INTO "build_sightings" ("run_id", "character_id", "seen_at") VALUES (?, ?, ?) ON CONFLICT ("run_id", "character_id") DO UPDATE SET "seen_at" = "excluded"."seen_at"',
    ].map((sql) => refusedBy(() => guarded.prepare(sql)));
    const refused = [
      'UPDATE "build_sightings" SET "run_id" = ?',
      'DELETE FROM "build_characters"',
    ].map((sql) => refusedBy(() => guarded.prepare(sql)));
    guarded.close();
    expect(admitted).toEqual([false, false]);
    expect(refused).toEqual([true, true]);
  });

  it('Store.builds over an empty store lists nothing, summarises nothing and an empty upsert changes no row', async () => {
    const t = createTestStore({ folders: fullSchemaFolders(), now: NOW });
    const { builds } = t.store;

    expect(builds.list({ league: LEAGUE, limit: 50, offset: 0, includePob: false })).toEqual({
      ok: true,
      value: { total: 0, rows: [] },
    });
    expect(builds.summary(LEAGUE)).toEqual({
      ok: true,
      value: { snapshot: null, latestRun: null, characters: 0, classes: [], skills: [] },
    });
    await expect(builds.upsertRuns([])).resolves.toEqual({ ok: true, value: 0 });
    await expect(builds.upsertCharacters([])).resolves.toEqual({ ok: true, value: 0 });
    await expect(builds.upsertSightings([])).resolves.toEqual({ ok: true, value: 0 });
    await t.mono.advanceAsync(0);
    await t.store.close();
  });
});
