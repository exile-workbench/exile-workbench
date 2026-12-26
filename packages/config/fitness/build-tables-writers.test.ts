// @layer module. S35 R11 (AC11): only the builds module and the store's builds folder write build_runs, build_characters and
// build_sightings; a write is a Kysely insertInto/updateTable/deleteFrom/replaceInto or an INSERT/UPDATE/DELETE/REPLACE text.
import { describe, expect, it } from 'vitest';
import { repoRoot } from './cruise.ts';
import { sourcesUnder } from './file-names.ts';

const TABLE = String.raw`build_(?:runs|characters|sightings)\b`;
const WRITES = [
  new RegExp(
    String.raw`\b(?:insertInto|updateTable|deleteFrom|replaceInto)\(\s*['"\x60]${TABLE}`,
    'u',
  ),
  new RegExp(
    String.raw`\b(?:INSERT\s+(?:OR\s+\w+\s+)?INTO|UPDATE|DELETE\s+FROM|REPLACE\s+INTO)\s+["\x60]?${TABLE}`,
    'iu',
  ),
] as const;
const OWNERS = ['apps/daemon/src/modules/builds/', 'packages/store/src/builds/'] as const;
const SELF = 'packages/config/fitness/build-tables-writers.test.ts';

const writes = (text: string): boolean => WRITES.some((pattern) => pattern.test(text));

describe('build tables writers', () => {
  it(
    'no file outside apps/daemon/src/modules/builds and packages/store/src/builds writes the three tables',
    { timeout: 60_000 },
    () => {
      // The patterns catch both forms a writer takes, and leave a read alone.
      expect(
        [
          "db.insertInto('build_runs')",
          'INSERT INTO "build_sightings" (run_id) VALUES (?)',
          'update build_characters set level = 1',
          "db.selectFrom('build_runs')",
          'SELECT * FROM build_characters',
        ].map(writes),
      ).toEqual([true, true, true, false, false]);

      const sources = sourcesUnder(repoRoot());
      // The owners' own upserts are seen, so a silent walk cannot pass.
      expect(
        sources.some((s) => s.path === 'packages/store/src/builds/upserts.ts' && writes(s.text)),
      ).toBe(true);
      const outside = sources
        .filter((s) => s.path !== SELF && !OWNERS.some((owner) => s.path.startsWith(owner)))
        .filter((s) => writes(s.text))
        .map((s) => s.path);
      expect(outside).toEqual([]);
    },
  );
});
