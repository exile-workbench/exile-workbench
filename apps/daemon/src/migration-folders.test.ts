// @layer module. The handed migration folders (S5 R3, R5): store first, then price, trade, ninja, liquidity, jobs, shop-watch, market-watch, sales-watch, scanner, stash, agent and builds, each an existing folder holding its 0001 file.
// eslint-disable-next-line no-restricted-imports -- the test lists the real migration folders on disk
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { migrationFolders } from './migration-folders.ts';

const repoPath = (relative: string): string =>
  fileURLToPath(new URL(`../../../${relative}`, import.meta.url));

describe('migrationFolders', () => {
  it('lists store, price, trade, ninja, liquidity, jobs, shop-watch, market-watch, sales-watch, scanner, stash, agent and builds in that order, at their folders', () => {
    expect(migrationFolders()).toEqual([
      { module: 'store', dir: repoPath('packages/store/migrations') },
      { module: 'price', dir: repoPath('apps/daemon/src/modules/price/migrations') },
      { module: 'trade', dir: repoPath('apps/daemon/src/modules/trade/migrations') },
      { module: 'ninja', dir: repoPath('apps/daemon/src/modules/ninja/migrations') },
      { module: 'liquidity', dir: repoPath('apps/daemon/src/modules/liquidity/migrations') },
      { module: 'jobs', dir: repoPath('apps/daemon/src/modules/jobs/migrations') },
      { module: 'shop-watch', dir: repoPath('apps/daemon/src/modules/shop-watch/migrations') },
      { module: 'market-watch', dir: repoPath('apps/daemon/src/modules/market-watch/migrations') },
      { module: 'sales-watch', dir: repoPath('apps/daemon/src/modules/sales-watch/migrations') },
      { module: 'scanner', dir: repoPath('apps/daemon/src/modules/scanner/migrations') },
      { module: 'stash', dir: repoPath('apps/daemon/src/modules/stash/migrations') },
      { module: 'agent', dir: repoPath('apps/daemon/src/modules/agent/migrations') },
      { module: 'builds', dir: repoPath('apps/daemon/src/modules/builds/migrations') },
    ]);
  });

  it('every folder exists and holds its 0001 migration', () => {
    const firstFiles = migrationFolders().map(
      (folder) => readdirSync(folder.dir).filter((name) => /^0001-.+\.sql$/.test(name)).length,
    );

    expect(firstFiles).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
  });
});
