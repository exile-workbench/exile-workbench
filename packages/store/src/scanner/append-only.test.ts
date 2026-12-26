// @layer module. S29 R13 (X49, CR1): the scanner store code and its migrations hold no UPDATE and no DELETE.
// eslint-disable-next-line no-restricted-imports -- the test reads the module's two migration files as text
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { scanStoreSource } from '../../testing/source-scan.ts';
import { MODULE_TABLES } from '../generated/module-tables.ts';
import { MUTABLE_TABLES, STORE_FOLDER_MODULES } from '../mutable-tables.ts';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const MIGRATIONS = ['0001-scan-runs.sql', '0002-scan-vanishes.sql'] as const;
const migrationText = (name: string): string =>
  readFileSync(
    new URL(`../../../../apps/daemon/src/modules/scanner/migrations/${name}`, import.meta.url),
    'utf8',
  );

describe('scanner append-only', () => {
  it('scanStoreSource over packages/store/src/scanner finds no hit and the migrations hold no UPDATE or DELETE', () => {
    const scan = scanStoreSource({
      root: ROOT,
      folderModules: STORE_FOLDER_MODULES,
      list: MUTABLE_TABLES,
      moduleTables: MODULE_TABLES,
    });
    expect(scan.files).toBeGreaterThan(0);
    expect(scan.hits).toEqual([]);
    expect(scan.failures).toEqual([]);
    for (const name of MIGRATIONS) {
      expect(migrationText(name)).not.toMatch(/\b(?:update|delete)\b/i);
    }
    expect(MUTABLE_TABLES.map((entry) => entry.table)).not.toContain('scan_runs');
    expect(MUTABLE_TABLES.map((entry) => entry.table)).not.toContain('scan_vanishes');
  });
});
