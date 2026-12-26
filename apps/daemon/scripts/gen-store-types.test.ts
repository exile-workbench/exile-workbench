// @layer e2e (it spawns the kysely-codegen CLI and tsc as real child processes). The store types generator (S5 R5, AC11, AC12): --verify refuses stale types or module tables, and a price query cannot read trade's table.
// eslint-disable-next-line no-restricted-imports -- the test copies the migration folders into its own temp root (S5 AC11)
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadScaledMs, spawnTracked } from '@exile-workbench/config/testing';
import type { MigrationFolder } from '@exile-workbench/store';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { migrationFolders } from '../src/migration-folders.ts';
import { genStoreTypes } from './gen-store-types.ts';

const repoPath = (relative: string): string =>
  fileURLToPath(new URL(`../../../${relative}`, import.meta.url));

const TSC = repoPath('node_modules/typescript/bin/tsc');
const TYPECHECK = repoPath('packages/store/testing/fixtures/typecheck');

type Tsc = { readonly code: number | null; readonly output: string };

const runTsc = async (project: string): Promise<Tsc> => {
  const child = spawnTracked(process.execPath, [TSC, '-p', project], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout?.on('data', (chunk: Buffer) => {
    output += chunk.toString('utf8');
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    output += chunk.toString('utf8');
  });
  const code = await new Promise<number | null>((done) => {
    child.once('close', (exitCode: number | null) => {
      done(exitCode);
    });
  });
  return { code, output };
};

describe('gen-store-types', () => {
  let root = '';
  let folders: MigrationFolder[] = [];
  let outDir = '';

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'ew-gen-store-types-test-'));
    folders = migrationFolders().map((folder) => {
      const dir = join(root, folder.module);
      cpSync(folder.dir, dir, { recursive: true });
      return { module: folder.module, dir };
    });
    outDir = join(root, 'generated');
    mkdirSync(outDir);
    // Six small migration files (about 3 KB) copied: only a machine stall (the gate's load, a disk or scanner pause) takes this past the 10 s hookTimeout default; 40 s = the x4 hook timeout, never under it.
  }, loadScaledMs(40_000));

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it(
    'a changed migration with stale generated files exits 1 under --verify and the regenerated files exit 0',
    () => {
      expect(genStoreTypes({ folders, outDir, verify: false }).exitCode).toBe(0);
      const trade = folders.find((folder) => folder.module === 'trade');
      writeFileSync(
        join(trade?.dir ?? root, '0002-listing-note.sql'),
        'ALTER TABLE listing_snapshots ADD COLUMN note TEXT;\n',
      );

      const stale = genStoreTypes({ folders, outDir, verify: true });
      const regenerated = genStoreTypes({ folders, outDir, verify: false });
      const fresh = genStoreTypes({ folders, outDir, verify: true });

      expect(stale.exitCode).toBe(1);
      expect(stale.detail[0]).toBe(
        'db.generated.ts is stale: run node apps/daemon/scripts/gen-store-types.ts',
      );
      expect(regenerated.exitCode).toBe(0);
      expect(fresh).toEqual({
        exitCode: 0,
        detail: ['db.generated.ts is up to date', 'module-tables.ts is up to date'],
      });
      expect(readFileSync(join(outDir, 'db.generated.ts'), 'utf8')).toContain(
        'note: string | null;',
      );
      // Four codegen runs, each a spawned node CLI: the bound on their total under gate load. A sync spawn cannot be cut by it, so a CLI that never exits is ended by the script's own 60 s spawn timeout.
    },
    loadScaledMs(30_000),
  );

  it(
    'a module-tables.ts that differs from schema_migrations.tables exits 1 under --verify',
    () => {
      expect(genStoreTypes({ folders, outDir, verify: false }).exitCode).toBe(0);
      const tablesFile = join(outDir, 'module-tables.ts');
      writeFileSync(
        tablesFile,
        readFileSync(tablesFile, 'utf8').replace(
          "price: 'price_checks';",
          "price: 'price_checks' | 'listing_snapshots';",
        ),
      );

      const verified = genStoreTypes({ folders, outDir, verify: true });

      expect(verified).toEqual({
        exitCode: 1,
        detail: [
          'db.generated.ts is up to date',
          'module-tables.ts differs from schema_migrations.tables: run node apps/daemon/scripts/gen-store-types.ts',
        ],
      });
      // Two codegen runs, each a spawned node CLI: the bound on their total under gate load, past the 5 s default.
    },
    loadScaledMs(30_000),
  );

  it(
    'the committed generated files match the M1 migrations',
    () => {
      const verified = genStoreTypes({
        folders: migrationFolders(),
        outDir: repoPath('packages/store/src/generated'),
        verify: true,
      });

      expect(verified.exitCode).toBe(0);
      // One codegen run, a spawned node CLI: the bound on it under gate load, past the 5 s default.
    },
    loadScaledMs(30_000),
  );

  it(
    'a price module query that selects from listing_snapshots fails the type check',
    async () => {
      const own = await runTsc(join(TYPECHECK, 'tsconfig.price-checks.json'));
      const foreign = await runTsc(join(TYPECHECK, 'tsconfig.reads-trade.json'));

      expect(own).toEqual({ code: 0, output: '' });
      expect(foreign.code).not.toBe(0);
      expect(foreign.output).toContain(`'"listing_snapshots"' is not assignable`);
      // Two tsc runs, each a cold compiler start: the bound on their total under gate load, past the 5 s default.
    },
    loadScaledMs(60_000),
  );
});
