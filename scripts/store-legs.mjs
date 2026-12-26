// The store's gate legs (S5 R4, R5): the table the gate runs them from, and the migration-lint leg over the daemon's migrationFolders().
// Usage: node scripts/store-legs.mjs. Exit 0 clean, 1 a finding, 2 did not run (a folder or file not read, a crash).
import { resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

/** @typedef {{ readonly module: string, readonly dir: string }} Folder */
/** @typedef {{ readonly exitCode: 0 | 1 | 2, readonly detail: readonly string[] }} LegOutcome */
/**
 * A store leg: a node script under the gate root, run when `needs` exists there. `summary` matches the
 * script's own last line, whose number must equal its exit: a crash before that line is did-not-run.
 * @typedef {{ readonly leg: string, readonly script: string, readonly args: readonly string[], readonly needs: string, readonly summary: RegExp }} StoreLeg
 */

/** The store's legs in the gate. kysely-codegen is the gate's one codegen leg (R5). @type {readonly StoreLeg[]} */
export const STORE_LEGS = Object.freeze([
  Object.freeze({
    leg: 'kysely-codegen',
    script: 'apps/daemon/scripts/gen-store-types.ts',
    args: Object.freeze(['--verify']),
    needs: 'packages/store/src/generated',
    summary: /^gen-store-types: exit (\d+)$/mu,
  }),
  Object.freeze({
    leg: 'migration-lint',
    script: 'scripts/store-legs.mjs',
    args: Object.freeze([]),
    needs: 'apps/daemon/src/migration-folders.ts',
    summary: /^store-legs: migration-lint exit (\d+)$/mu,
  }),
]);

/**
 * R4: lints `folders`, or the daemon's migrationFolders() when none are handed. Loaded on demand, so
 * the gate reads the table above without loading the store.
 * @param {readonly Folder[] | undefined} folders @returns {Promise<LegOutcome>}
 */
export const migrationLint = async (folders) => {
  const { lintMigrations } = await import('../packages/store/src/index.ts');
  const handed =
    folders ?? (await import('../apps/daemon/src/migration-folders.ts')).migrationFolders();
  const { exitCode, findings } = lintMigrations(handed);
  const detail = findings.map((f) => `${f.rule}: ${f.file}`);
  return exitCode === 2
    ? {
        exitCode,
        detail: [...detail, `not read: a folder or file of ${handed.map((f) => f.dir).join(', ')}`],
      }
    : { exitCode, detail };
};

/** @param {unknown} error */
const messageOf = (error) => (error instanceof Error ? error.message : String(error));

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  /** @type {LegOutcome} */ let outcome;
  try {
    outcome = await migrationLint(undefined);
  } catch (error) {
    outcome = { exitCode: 2, detail: [`crashed: ${messageOf(error)}`] };
  }
  const summary = `store-legs: migration-lint exit ${String(outcome.exitCode)}`;
  process.stdout.write(`${[...outcome.detail, summary].join('\n')}\n`);
  process.exitCode = outcome.exitCode;
}
