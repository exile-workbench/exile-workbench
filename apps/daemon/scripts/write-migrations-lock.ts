// Writes migrations.lock.json (TS-DATA-11) for a new migration: `pnpm migrations:lock`. A changed hash is refused here too.
// eslint-disable-next-line no-restricted-imports -- writes the lock file
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrationFolders } from '../src/migration-folders.ts';
import { lockOf, lockProblems, readLock } from '../src/migration-lock.ts';

const run = (): void => {
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const lockPath = `${root}migrations.lock.json`;
  const actual = lockOf(migrationFolders(), root);
  const changed = lockProblems(readLock(lockPath), actual).filter(
    (problem) => !problem.includes('not in migrations.lock.json'),
  );
  if (changed.length > 0) {
    process.stderr.write(`${changed.join('\n')}\n`);
    process.exitCode = 1;
    return;
  }
  writeFileSync(lockPath, `${JSON.stringify(actual, null, 2)}\n`);
};

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  run();
}
