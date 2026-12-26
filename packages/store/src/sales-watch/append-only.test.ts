// @layer module. S12c AC24 (X49, CR1): the sales-watch store code and its migrations hold no UPDATE and no DELETE.
// lift-verified 2026-10-31 no-restricted-imports fires on node:fs without it
// eslint-disable-next-line no-restricted-imports -- the test reads the module's two migration files as text
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { scanStoreSource } from '../../testing/source-scan.ts';
import { MODULE_TABLES } from '../generated/module-tables.ts';
import { MUTABLE_TABLES, STORE_FOLDER_MODULES } from '../mutable-tables.ts';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const MIGRATIONS = ['0001-merchant-sales.sql', '0002-sold-stamps.sql'] as const;
const migrationText = (name: string): string =>
  readFileSync(
    new URL(`../../../../apps/daemon/src/modules/sales-watch/migrations/${name}`, import.meta.url),
    'utf8',
  );

describe('sales-watch append-only', () => {
  it('scanStoreSource over packages/store/src/sales-watch finds no hit and the migrations hold no UPDATE or DELETE', () => {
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
    expect(MUTABLE_TABLES.map((entry) => entry.table)).not.toContain('merchant_sales');
    expect(MUTABLE_TABLES.map((entry) => entry.table)).not.toContain('sold_stamps');
  });
});
