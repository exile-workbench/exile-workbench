// The handed migration folders (S5 R3, R5): the store's own folder first, then each module's in registry order.
import { fileURLToPath } from 'node:url';
import type { MigrationFolder } from '@exile-workbench/store';
import { storeMigrationFolder } from '@exile-workbench/store/codegen';

const folderOf = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url));

/** Every migration folder the daemon hands the store, in apply order. Later plans append their module's folder. */
export const migrationFolders = (): MigrationFolder[] => [
  storeMigrationFolder,
  { module: 'price', dir: folderOf('./modules/price/migrations') },
  { module: 'trade', dir: folderOf('./modules/trade/migrations') },
  { module: 'ninja', dir: folderOf('./modules/ninja/migrations') },
  { module: 'liquidity', dir: folderOf('./modules/liquidity/migrations') },
  { module: 'jobs', dir: folderOf('./modules/jobs/migrations') },
  { module: 'shop-watch', dir: folderOf('./modules/shop-watch/migrations') },
  { module: 'market-watch', dir: folderOf('./modules/market-watch/migrations') },
  { module: 'sales-watch', dir: folderOf('./modules/sales-watch/migrations') },
  { module: 'scanner', dir: folderOf('./modules/scanner/migrations') },
  { module: 'stash', dir: folderOf('./modules/stash/migrations') },
  { module: 'agent', dir: folderOf('./modules/agent/migrations') },
  { module: 'builds', dir: folderOf('./modules/builds/migrations') },
];
