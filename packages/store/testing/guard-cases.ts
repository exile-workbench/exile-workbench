// The statement guard's fixture suite (S9 R2, R3): one row per admitted and refused form plus the evasion rows, judged against MUTABLE_TABLES.

type GuardCase = { readonly form: string; readonly sql: string; readonly admitted: boolean };

const META_UPSERT =
  'insert into "meta" ("key", "value", "updated_at") values (?, ?, ?) on conflict ("key") do update set "value" = "excluded"."value", "updated_at" = "excluded"."updated_at"';

export const GUARD_CASES: readonly GuardCase[] = [
  // Admitted statements.
  { form: 'select', sql: 'SELECT count(*) FROM price_checks', admitted: true },
  { form: 'insert', sql: 'INSERT INTO price_checks (ts, kind) VALUES (@ts, ?)', admitted: true },
  {
    form: 'insert quoted lower case',
    sql: 'insert into "listing_snapshots" ("id") values (?)',
    admitted: true,
  },
  {
    form: 'insert or ignore',
    sql: 'INSERT OR IGNORE INTO "meta" ("key") VALUES (?)',
    admitted: true,
  },
  {
    form: 'insert on conflict do nothing',
    sql: 'INSERT INTO "meta" ("key") VALUES (?) ON CONFLICT DO NOTHING',
    admitted: true,
  },
  { form: 'meta upsert (compiled)', sql: META_UPSERT, admitted: true },
  {
    form: 'update of a listed column',
    sql: 'UPDATE "meta" SET "value" = ?, "updated_at" = ? WHERE "key" = ?',
    admitted: true,
  },
  {
    form: 'update with IS DISTINCT FROM in its WHERE',
    sql: 'UPDATE "meta" SET "value" = ? WHERE "key" IS DISTINCT FROM ?',
    admitted: true,
  },
  {
    form: 'update with a parenthesised SET value',
    sql: 'UPDATE "meta" SET "value" = coalesce(?, (SELECT 1 FROM meta)), "updated_at" = ? WHERE "key" = ?',
    admitted: true,
  },
  { form: 'begin immediate', sql: 'BEGIN IMMEDIATE', admitted: true },
  { form: 'commit', sql: 'COMMIT', admitted: true },
  {
    form: 'mixed-case update of a listed column',
    sql: 'uPdAtE "meta" SeT "value" = ?',
    admitted: true,
  },
  { form: 'rollback', sql: 'ROLLBACK', admitted: true },
  { form: 'savepoint', sql: 'SAVEPOINT sp1', admitted: true },
  { form: 'release', sql: 'RELEASE sp1', admitted: true },
  { form: 'one trailing semicolon', sql: 'SELECT 1;', admitted: true },
  // Admitted PRAGMA forms (R2).
  { form: 'pragma read synchronous', sql: 'PRAGMA synchronous', admitted: true },
  { form: 'pragma read journal_mode', sql: 'PRAGMA journal_mode', admitted: true },
  { form: 'pragma read user_version', sql: 'PRAGMA user_version', admitted: true },
  { form: 'pragma read page_count', sql: 'PRAGMA page_count', admitted: true },
  { form: 'pragma read freelist_count', sql: 'PRAGMA freelist_count', admitted: true },
  { form: 'pragma read data_version', sql: 'PRAGMA data_version', admitted: true },
  { form: 'pragma table_info', sql: 'PRAGMA table_info("meta")', admitted: true },
  { form: 'pragma index_list', sql: 'PRAGMA index_list(meta)', admitted: true },
  { form: 'pragma index_info', sql: "PRAGMA index_info('meta_pk')", admitted: true },
  { form: 'pragma quick_check', sql: 'PRAGMA quick_check', admitted: true },
  { form: 'pragma integrity_check', sql: 'PRAGMA integrity_check', admitted: true },
  { form: 'pragma synchronous = NORMAL', sql: 'PRAGMA synchronous = NORMAL', admitted: true },
  { form: 'pragma synchronous = FULL', sql: 'PRAGMA synchronous = FULL', admitted: true },
  { form: 'pragma wal_checkpoint(PASSIVE)', sql: 'PRAGMA wal_checkpoint(PASSIVE)', admitted: true },
  {
    form: 'pragma wal_checkpoint(TRUNCATE)',
    sql: 'PRAGMA wal_checkpoint(TRUNCATE)',
    admitted: true,
  },
  // Refused PRAGMA forms (R2), the ones that change the database first.
  { form: 'pragma writable_schema', sql: 'PRAGMA writable_schema = ON', admitted: false },
  { form: 'pragma user_version set', sql: 'PRAGMA user_version = 5', admitted: false },
  { form: 'pragma schema_version', sql: 'PRAGMA schema_version', admitted: false },
  { form: 'pragma journal_mode = DELETE', sql: 'PRAGMA journal_mode = DELETE', admitted: false },
  { form: 'pragma journal_mode = WAL', sql: 'PRAGMA journal_mode = WAL', admitted: false },
  { form: 'pragma foreign_keys set', sql: 'PRAGMA foreign_keys = ON', admitted: false },
  { form: 'pragma trusted_schema set', sql: 'PRAGMA trusted_schema = ON', admitted: false },
  { form: 'pragma locking_mode', sql: 'PRAGMA locking_mode = EXCLUSIVE', admitted: false },
  { form: 'pragma auto_vacuum', sql: 'PRAGMA auto_vacuum = FULL', admitted: false },
  { form: 'pragma incremental_vacuum', sql: 'PRAGMA incremental_vacuum(10)', admitted: false },
  { form: 'pragma optimize', sql: 'PRAGMA optimize', admitted: false },
  { form: 'pragma synchronous = OFF', sql: 'PRAGMA synchronous = OFF', admitted: false },
  {
    form: 'pragma wal_checkpoint(RESTART)',
    sql: 'PRAGMA wal_checkpoint(RESTART)',
    admitted: false,
  },
  { form: 'pragma schema-qualified', sql: 'PRAGMA main.synchronous', admitted: false },
  { form: 'pragma unlisted', sql: 'PRAGMA cache_size = 1', admitted: false },
  // Refused mutations (R2).
  {
    form: 'update of an unlisted table',
    sql: 'UPDATE "price_checks" SET "status" = ?',
    admitted: false,
  },
  { form: 'update of an unlisted column', sql: 'UPDATE "meta" SET "key" = ?', admitted: false },
  { form: 'update or replace', sql: 'UPDATE OR REPLACE "meta" SET "value" = ?', admitted: false },
  { form: 'update of an unquoted table', sql: 'UPDATE meta SET "value" = ?', admitted: false },
  { form: 'delete', sql: 'DELETE FROM "listing_snapshots"', admitted: false },
  { form: 'delete of meta', sql: 'DELETE FROM "meta" WHERE "key" = ?', admitted: false },
  {
    form: 'replace',
    sql: 'REPLACE INTO "meta" ("key", "value", "updated_at") VALUES (?, ?, ?)',
    admitted: false,
  },
  {
    form: 'insert or replace',
    sql: 'INSERT OR REPLACE INTO "meta" ("key", "value", "updated_at") VALUES (?, ?, ?)',
    admitted: false,
  },
  {
    form: 'upsert of an unlisted table',
    sql: 'INSERT INTO "price_checks" ("id") VALUES (?) ON CONFLICT ("id") DO UPDATE SET "status" = ?',
    admitted: false,
  },
  {
    form: 'upsert of an unlisted column',
    sql: 'INSERT INTO "meta" ("key") VALUES (?) ON CONFLICT ("key") DO UPDATE SET "key" = ?',
    admitted: false,
  },
  // Refused statements of any other kind (DDL included).
  { form: 'create table', sql: 'CREATE TABLE x (id INTEGER PRIMARY KEY) STRICT', admitted: false },
  { form: 'drop table', sql: 'DROP TABLE "meta"', admitted: false },
  { form: 'alter table', sql: 'ALTER TABLE "meta" ADD COLUMN x TEXT', admitted: false },
  { form: 'attach', sql: "ATTACH DATABASE 'x.db' AS x", admitted: false },
  { form: 'vacuum', sql: 'VACUUM', admitted: false },
  { form: 'empty text', sql: '  ', admitted: false },
  // Evasion rows: what the judge cannot read or would misread is refused.
  {
    form: 'evasion: an unquoted SET column after a listed one',
    sql: 'UPDATE "meta" SET "value" = ?, key = ?',
    admitted: false,
  },
  { form: 'evasion: an unquoted SET column', sql: 'UPDATE "meta" SET value = ?', admitted: false },
  {
    form: 'evasion: an unquoted column in an upsert SET',
    sql: 'insert into "meta" ("key") values (?) on conflict ("key") do update set "value" = ?, key = ?',
    admitted: false,
  },
  {
    form: 'evasion: a row-value SET',
    sql: 'UPDATE "meta" SET ("value", "key") = (?, ?)',
    admitted: false,
  },
  {
    form: 'evasion: WITH before UPDATE',
    sql: 'WITH x AS (SELECT 1) UPDATE "meta" SET "value" = ?',
    admitted: false,
  },
  {
    form: 'evasion: WITH before DELETE',
    sql: 'WITH x AS (SELECT 1) DELETE FROM "meta"',
    admitted: false,
  },
  {
    form: 'evasion: WITH before INSERT',
    sql: 'WITH x AS (SELECT 1) INSERT INTO "meta" ("key") SELECT 1',
    admitted: false,
  },
  {
    form: 'evasion: a block comment between SET and the column',
    sql: 'UPDATE "meta" SET /* c */ "value" = ?',
    admitted: false,
  },
  {
    form: 'evasion: a line comment after a comma',
    sql: 'UPDATE "meta" SET "value" = ?, -- c\n"updated_at" = ?',
    admitted: false,
  },
  { form: 'evasion: a backtick identifier', sql: 'UPDATE `meta` SET `value` = ?', admitted: false },
  { form: 'evasion: a bracket identifier', sql: 'UPDATE [meta] SET [value] = ?', admitted: false },
  { form: 'evasion: a stray byte', sql: 'SELECT 1 \u0001', admitted: false },
  { form: 'evasion: a non-ASCII space', sql: 'SELECT 1', admitted: false },
  { form: 'evasion: an unterminated block comment', sql: 'SELECT 1 /* open', admitted: false },
  { form: 'evasion: an unterminated string', sql: "SELECT 'open", admitted: false },
  { form: 'evasion: two statements', sql: 'SELECT 1; DELETE FROM "meta"', admitted: false },
  {
    form: 'evasion: two statements behind a comment',
    sql: 'SELECT 1; /* c */ PRAGMA writable_schema = ON',
    admitted: false,
  },
  {
    form: 'evasion: IS DISTINCT FROM hides a second SET target',
    sql: `UPDATE "meta" SET "value" = 1 IS DISTINCT FROM 2, "key" = 'HACKED'`,
    admitted: false,
  },
  {
    form: 'evasion: IS NOT DISTINCT FROM hides a second upsert SET target',
    sql: `INSERT INTO "meta" ("key", "value", "updated_at") VALUES ('k', 'x', 2) ON CONFLICT ("key") DO UPDATE SET "value" = 1 IS NOT DISTINCT FROM 2, "key" = 'HACKED2'`,
    admitted: false,
  },
  {
    form: 'evasion: an unclosed paren in a SET value',
    sql: 'UPDATE "meta" SET "value" = (1, "key" = 2',
    admitted: false,
  },
  {
    form: 'evasion: a stray close paren in a SET value',
    sql: 'UPDATE "meta" SET "value" = 1), "key" = 2',
    admitted: false,
  },
  {
    form: 'evasion: an empty SET value',
    sql: 'UPDATE "meta" SET "value" = WHERE 1',
    admitted: false,
  },
  {
    form: 'evasion: an upsert SET list ending at FROM',
    sql: 'INSERT INTO "meta" ("key") VALUES (?) ON CONFLICT ("key") DO UPDATE SET "value" = 1 FROM x',
    admitted: false,
  },
  {
    form: 'evasion: a table-valued pragma function in a SELECT',
    sql: "SELECT * FROM pragma_optimize('0x10002')",
    admitted: false,
  },
  {
    form: 'evasion: a bare table-valued pragma in a SELECT',
    sql: 'SELECT * FROM pragma_optimize',
    admitted: false,
  },
  {
    form: 'evasion: a quoted table-valued pragma',
    sql: 'SELECT * FROM "PRAGMA_optimize"',
    admitted: false,
  },
  {
    form: 'evasion: a single-quoted table-valued pragma',
    sql: "SELECT * FROM 'pragma_optimize'('0x10002')",
    admitted: false,
  },
  {
    form: 'evasion: an upper-case single-quoted table-valued pragma',
    sql: "SELECT * FROM 'PRAGMA_OPTIMIZE'('0x10002')",
    admitted: false,
  },
  {
    form: 'evasion: a schema-qualified single-quoted table-valued pragma',
    sql: "SELECT * FROM main.'pragma_optimize'('0x10002')",
    admitted: false,
  },
  {
    form: 'evasion: a single-quoted table-valued pragma in a join list',
    sql: "SELECT * FROM meta, 'pragma_optimize'('0x10002')",
    admitted: false,
  },
  {
    form: 'evasion: a single-quoted table-valued pragma after IN in a SET value',
    sql: `UPDATE "meta" SET "value" = 'x' IN 'pragma_optimize'`,
    admitted: false,
  },
  {
    form: 'evasion: a table-valued pragma inside an INSERT',
    sql: 'INSERT INTO "meta" ("key") SELECT name FROM pragma_function_list',
    admitted: false,
  },
  {
    form: 'evasion: mixed-case keywords',
    sql: 'Update "price_checks" Set "status" = ?',
    admitted: false,
  },
] as const;
