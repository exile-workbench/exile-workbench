// The migration check of TS-DATA-12: every committed .sql file of the repo and the keywords an expand-only release must not carry.
// eslint-disable-next-line no-restricted-imports -- the migration folders on disk are the subject of this check
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { byCodeUnit } from './by-code-unit.ts';
import { MODULES_DIR, moduleNames } from './cruise.ts';

export type MigrationFile = { readonly path: string; readonly sql: string };

const STORE_DIR = 'packages/store/migrations';

const sqlIn = (root: string, dir: string): string[] =>
  existsSync(join(root, dir))
    ? readdirSync(join(root, dir))
        .filter((name) => name.endsWith('.sql'))
        .map((name) => `${dir}/${name}`)
    : [];

/** Every migration file under `root`: the store's folder and each module's `migrations/` folder, by path. */
export const readMigrations = (root: string): readonly MigrationFile[] => {
  const moduleDirs = moduleNames(root).map((name) => `${MODULES_DIR}/${name}/migrations`);
  return [STORE_DIR, ...moduleDirs]
    .flatMap((dir) => sqlIn(root, dir))
    .sort(byCodeUnit)
    .map((path) => ({ path, sql: readFileSync(join(root, path), 'utf8') }));
};

/** Comments and quoted text blanked, so a word inside them never matches. */
const stripSql = (sql: string): string =>
  sql
    .replace(/\/\*[\s\S]*?\*\//gu, ' ')
    .replace(/--[^\n]*/gu, ' ')
    .replace(/'(?:[^']|'')*'/gu, "''")
    .replace(/"(?:[^"]|"")*"/gu, '""');

/** TS-DATA-12: files that carry DROP or RENAME and are not named `*.contract.sql`. */
export const expandContractViolations = (files: readonly MigrationFile[]): readonly string[] =>
  files
    .filter((file) => !file.path.endsWith('.contract.sql'))
    .filter((file) => /\b(?:DROP|RENAME)\b/iu.test(stripSql(file.sql)))
    .map((file) => file.path);
