// @layer module. S37 R12, review W4: only the price module reads the ratesFallback peer (and the module that provides it),
// so market-watch, sales-watch, stash and the agent doors keep S8's table alone; S37 R11 (10.12.2026): the ninja module
// reads it too, only to check a new league's pass, never to serve a rate. A planted reader proves the check can fail.
import { describe, expect, it } from 'vitest';
import { repoRoot } from './cruise.ts';
import { sourceFiles } from './local-modules.ts';

const MODULE_OF = /^apps\/daemon\/src\/modules\/([^/]+)\//;
const READERS = ['price', 'rates-fallback', 'ninja'] as const;
const PEER = /\bratesFallback\b/;

/** The module files outside price/, rates-fallback/ and ninja/ whose text names the peer. */
const offenders = (files: readonly { readonly path: string; readonly text: string }[]): string[] =>
  files
    .filter(({ path, text }) => {
      const module = MODULE_OF.exec(path)?.[1];
      return (
        module !== undefined && !READERS.some((reader) => reader === module) && PEER.test(text)
      );
    })
    .map(({ path }) => path);

describe('fitness: the ratesFallback peer has one reader (S37 R12)', () => {
  it('no module but price, rates-fallback and ninja names it', () => {
    const files = sourceFiles(repoRoot());
    // A walk that read nothing would pass for the wrong reason.
    expect(files.map((f) => f.path)).toContain('apps/daemon/src/modules/price/market.ts');
    expect(offenders(files)).toEqual([]);
  });

  it('a planted read in market-watch is named, the price module is not', () => {
    const files = [
      {
        path: 'apps/daemon/src/modules/market-watch/planted.ts',
        text: 'const rates = ctx.peers.ratesFallback?.ratesOf(league);',
      },
      { path: 'apps/daemon/src/modules/price/market.ts', text: 'ratesFallback' },
    ];
    expect(offenders(files)).toEqual(['apps/daemon/src/modules/market-watch/planted.ts']);
  });
});
