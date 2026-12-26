// What the market's commands stand on in the daemon (S42 R1, R27): the port over the peers, the folder of found listings, the trade site's lines out of each game's checkout, and the site's address for the links.
import { join } from 'node:path';
import { createListingStore, createSiteStats, type MarketDeps } from '@exile-workbench/pob';
import { TRADE_HOST } from '@exile-workbench/trade';
import { readDataFile, type FsAdapter } from '../../adapters/fs.ts';
import type { BaseContext } from '../../define-module.ts';
import type { PobPlace } from '../../pob-place.ts';
import { marketPortOf } from './market-port.ts';

const SITE_STATS = ['src', 'Data', 'TradeSiteStats.lua'] as const;

type Place = { readonly files: FsAdapter; readonly dirs: PobPlace['dirs'] };

export const marketOf = (ctx: BaseContext, { files, dirs }: Place): MarketDeps => {
  const { dataDir, clock } = ctx;
  return {
    port: marketPortOf(ctx),
    listings: createListingStore({ files, dir: join(dataDir, 'pob', 'listings'), clock }),
    siteStats: createSiteStats((game) => {
      const read = readDataFile(join(dirs[game], ...SITE_STATS));
      if (!read.ok) {
        throw new Error(`${SITE_STATS.join('/')} of ${game} cannot be read`);
      }
      return new TextDecoder().decode(read.value);
    }),
    nowMs: clock.nowMs,
    site: TRADE_HOST,
  };
};
