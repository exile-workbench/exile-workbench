// @layer unit. S11 Task 10: the export-pg names resolve through the store's barrel and its testing entry (covers no AC).
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { ExportLine, ExportPgStore, ImportPage, ImportReport } from '@exile-workbench/store';
import { REQUIRED_MIGRATIONS } from '@exile-workbench/store';
import { exportPgFolders, fullSchemaFolders } from '@exile-workbench/store/testing';

describe('export-pg barrels', () => {
  it("REQUIRED_MIGRATIONS resolves from @exile-workbench/store with spec R10's six files, fullSchemaFolders from @exile-workbench/store/testing, and ExportPgStore, ImportPage, ImportReport and ExportLine compile through a type-only import of @exile-workbench/store", () => {
    expect(REQUIRED_MIGRATIONS.map((m) => `${m.module}/${m.file}`)).toStrictEqual([
      'price/0001-price-checks.sql',
      'price/0002-price-checks-cache-key.sql',
      'trade/0001-listing-snapshots.sql',
      'shop-watch/0001-my-listings.sql',
      'sales-watch/0001-merchant-sales.sql',
      'sales-watch/0002-sold-stamps.sql',
    ]);
    expect(fullSchemaFolders().map((folder) => folder.module)).toContain('shop-watch');
    expect(exportPgFolders().map((folder) => folder.module)).toContain('sales-watch');
    expectTypeOf<ExportPgStore['importPage']>().parameter(0).toExtend<Omit<ImportPage, 'nowMs'>>();
    expectTypeOf<ImportReport['rungsStripped']>().toEqualTypeOf<number>();
    expectTypeOf<ExportLine['ref']['offset']>().toEqualTypeOf<number>();
  });
});
