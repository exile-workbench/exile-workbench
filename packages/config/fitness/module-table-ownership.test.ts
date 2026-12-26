// @layer module. TS-MOD-16: a module's store folder names only its own tables, read from the repo and a planted tree.
import { describe, expect, it } from 'vitest';
import { byCodeUnit } from './by-code-unit.ts';
import { repoRoot, tree } from './cruise.ts';
import {
  moduleStoreFolders,
  tableOwners,
  tableOwnershipViolations,
  type ForeignRead,
  type SharedFolder,
} from './module-table-ownership.ts';

/** Reads of another module's table that a spec settles, each by exact file and table. */
const FOREIGN_READS = [
  {
    file: 'packages/store/src/liquidity/rebuild-op.ts',
    table: 'price_checks',
    reason:
      'S13 R16: the rebuild counts the stored run rows of price_checks to learn them all (spec S13)',
  },
  {
    file: 'packages/store/src/liquidity/unconsumed.ts',
    table: 'price_checks',
    reason:
      'S13 R11, R14: the drain reads the price_checks run rows above its last check id (spec S13)',
  },
  {
    file: 'packages/store/src/scanner/pick.ts',
    table: 'listing_snapshots',
    reason:
      "S29 R2: the pick reads listing_snapshots read-only, its writer stays the trade module's ingest (spec S29)",
  },
] as const satisfies readonly ForeignRead[];

/** Store folders no module owns: each serves every module's tables by design, so it is not read for ownership. */
const SHARED_STORE_FOLDERS = [
  { folder: 'archive', reason: 'S5 R8: the JSONL archive appender, one stream per module' },
  {
    folder: 'duckdb',
    reason: "S18 R28: the grading child's read-only door over every module's snapshot copy",
  },
  {
    folder: 'export-pg',
    reason: "S11 R6: the PostgreSQL export, which copies every module's tables",
  },
  {
    folder: 'generated',
    reason: 'S5 R5: the generated row types and module-tables.ts of every table',
  },
  { folder: 'parquet', reason: "S18 R8: the closed-day judge over every stream's archive folders" },
  {
    folder: 'read-worker',
    reason: "S9 R23: the heavy-read runner that runs any module's registered read",
  },
  {
    folder: 'rebuild',
    reason: "S9 R29: rebuilds a module's rows from the archive, for any module",
  },
  { folder: 'settings', reason: 'S5 R22: settings.json on disk, no table' },
  { folder: 'snapshot', reason: 'S9 R5: the integrity check of a whole-database copy' },
  { folder: 'writer', reason: "S5 R6: the one batch writer that commits every module's ops" },
] as const satisfies readonly SharedFolder[];

const byKey = <T>([a]: readonly [string, T], [b]: readonly [string, T]): number => byCodeUnit(a, b);

describe('fitness: a module names only its own tables', () => {
  it('no module store folder names another module table outside FOREIGN_READS, every folder read', () => {
    const root = repoRoot();
    // A folder walk that found nothing would pass vacuously: the first store folders are known members.
    expect([...moduleStoreFolders(root, tableOwners(root)).entries()]).toEqual(
      expect.arrayContaining([
        ['pricing', 'price'],
        ['meta', 'store'],
        ['trade', 'trade'],
        ['scanner', 'scanner'],
      ]),
    );
    expect(tableOwnershipViolations(root, FOREIGN_READS, SHARED_STORE_FOLDERS)).toEqual([]);
  });

  it('a raw SQL string, a Kysely alias, a template part and an unlisted file naming another module table are named, a comment and the module own table are not, an unlisted store folder and stale entries are named', () => {
    const root = tree('table-ownership');

    // Positive control: the owners map and both folders were read, so a clean file is a pass, not a miss.
    expect([...tableOwners(root).entries()].toSorted(byKey)).toEqual([
      ['listing_snapshots', 'trade'],
      ['price_checks', 'price'],
      ['scan_runs', 'scanner'],
    ]);
    expect([...moduleStoreFolders(root, tableOwners(root)).entries()].toSorted(byKey)).toEqual([
      ['pricing', 'price'],
      ['scanner', 'scanner'],
    ]);
    const fix = (file: string, table: string, owner: string): string =>
      `TS-MOD-16: packages/store/src/${file} names ${table}, a table of module ${owner}. Fix: take the rows through that module's store API, or name the read in FOREIGN_READS with its spec line`;
    expect(
      tableOwnershipViolations(
        root,
        [
          {
            file: 'packages/store/src/scanner/listed.ts',
            table: 'price_checks',
            reason: 'planted',
          },
          {
            file: 'packages/store/src/scanner/clean.ts',
            table: 'listing_snapshots',
            reason: 'stale',
          },
        ],
        [
          { folder: 'generated', reason: 'planted' },
          { folder: 'writer', reason: 'planted' },
          { folder: 'archive', reason: 'absent' },
          { folder: 'scanner', reason: 'a module folder' },
        ],
      ).toSorted(byCodeUnit),
    ).toEqual([
      'TS-MOD-16: FOREIGN_READS lists packages/store/src/scanner/clean.ts naming listing_snapshots, which it no longer names. Fix: delete the entry',
      'TS-MOD-16: SHARED_STORE_FOLDERS lists archive, which is no shared store folder. Fix: delete the entry',
      'TS-MOD-16: SHARED_STORE_FOLDERS lists scanner, which is no shared store folder. Fix: delete the entry',
      fix('pricing/raw.ts', 'scan_runs', 'scanner'),
      "TS-MOD-16: packages/store/src/rogue is neither a module's store folder nor in SHARED_STORE_FOLDERS. Fix: name it after its module, or list it with the reason it serves every module",
      fix('scanner/kysely.ts', 'listing_snapshots', 'trade'),
      fix('scanner/listed.ts', 'listing_snapshots', 'trade'),
      fix('scanner/template.ts', 'price_checks', 'price'),
    ]);
  });

  it('a tree with no MODULE_TABLES did not run (a throw), never a pass', () => {
    expect(() => tableOwners(tree('module-shape'))).toThrow(/TS-MOD-16 did not run/u);
  });
});
